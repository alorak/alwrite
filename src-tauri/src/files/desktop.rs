//! Files named by paths, chosen in the dialogs of the system.

use std::{
    collections::{hash_map::DefaultHasher, HashMap},
    fs::Metadata,
    hash::{Hash, Hasher},
    sync::{mpsc, Mutex},
};

use serde_json::Value;
use tauri::WebviewWindow;
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder};

use super::*;
use crate::{host_action, show_window};

// ---- Opening -------------------------------------------------------------

const EXTENSIONS: [&str; 6] = ["docx", "doc", "odt", "docm", "dotx", "dotm"];

/// Files the user chose. The page only receives ids, so it can never read or
/// overwrite a path of its own.
#[derive(Default)]
pub struct Files {
    pub(super) waiting: Mutex<Vec<FileRef>>,
    known: Mutex<HashMap<u32, Known>>,
    /// Where the next PDF goes.
    pdf: Mutex<Option<PathBuf>>,
}

#[derive(Clone)]
struct Known {
    path: PathBuf,
    /// The file as it was last read or written, to notice changes by others.
    stamp: Option<Stamp>,
}

type Stamp = (SystemTime, u64);

fn stamp(metadata: &Metadata) -> Option<Stamp> {
    Some((metadata.modified().ok()?, metadata.len()))
}

fn stamp_of(path: &Path) -> Option<Stamp> {
    fs::metadata(path).ok().as_ref().and_then(stamp)
}

/// Only shown, never sent back.
fn folder_name(app: &AppHandle, path: &Path) -> String {
    let folder = path.parent().unwrap_or(Path::new(""));
    match app.path().home_dir() {
        Ok(home) => match folder.strip_prefix(&home) {
            Ok(rest) if rest.as_os_str().is_empty() => "~".into(),
            Ok(rest) => Path::new("~").join(rest).to_string_lossy().into_owned(),
            Err(_) => folder.to_string_lossy().into_owned(),
        },
        Err(_) => folder.to_string_lossy().into_owned(),
    }
}

fn register(app: &AppHandle, path: PathBuf, stamp: Option<Stamp>) -> FileRef {
    let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    let file = FileRef {
        id,
        name: file_name(&path),
        folder: folder_name(app, &path),
    };
    let known = Known { path, stamp };
    app.state::<Files>().known.lock().unwrap().insert(id, known);
    file
}

/// The number a file already has, so that the page finds its open document again.
/// After "Save As" onto an open file there are two; the later one wrote it last.
fn number_of(known: &HashMap<u32, Known>, path: &Path) -> Option<u32> {
    let real = |path: &Path| fs::canonicalize(path).unwrap_or_else(|_| path.into());
    let wanted = real(path);
    known
        .iter()
        .filter(|(_, file)| real(&file.path) == wanted)
        .map(|(id, _)| *id)
        .max()
}

fn is_document(path: &Path) -> bool {
    path.extension().is_some_and(|extension| {
        EXTENSIONS
            .iter()
            .any(|known| extension.eq_ignore_ascii_case(known))
    }) && path.is_file()
}

/// Files named on the command line. Relative names belong to the folder the
/// command was run in, which is not the folder of an app that already runs.
pub fn from_arguments(
    arguments: impl Iterator<Item = std::ffi::OsString>,
    folder: &Path,
) -> Vec<PathBuf> {
    arguments.map(|argument| folder.join(argument)).collect()
}

pub fn open(app: &AppHandle, paths: Vec<PathBuf>) {
    let files: Vec<FileRef> = paths
        .into_iter()
        .filter(|path| is_document(path))
        // The file behind a link is the one to be replaced when saving.
        .map(|path| {
            if path.is_symlink() {
                fs::canonicalize(&path).unwrap_or(path)
            } else {
                path
            }
        })
        .map(|path| {
            remember(app, &path);
            let number = number_of(&app.state::<Files>().known.lock().unwrap(), &path);
            match number {
                Some(id) => FileRef {
                    id,
                    name: file_name(&path),
                    folder: folder_name(app, &path),
                },
                None => register(app, path, None),
            }
        })
        .collect();
    if files.is_empty() {
        return;
    }
    app.state::<Files>().waiting.lock().unwrap().extend(files);
    show_window(app);
    host_action(app, "open-files", Value::Null);
}

fn dialog(app: &AppHandle) -> FileDialogBuilder<tauri::Wry> {
    let dialog = app.dialog().file();
    match app.get_webview_window(crate::MAIN_WINDOW) {
        Some(window) => dialog.set_parent(&window),
        None => dialog,
    }
}

pub fn pick(app: &AppHandle) {
    show_window(app);
    let dialog = dialog(app).add_filter(t("Documents"), &EXTENSIONS);
    let app = app.clone();
    dialog.pick_files(move |chosen| {
        let paths = chosen
            .unwrap_or_default()
            .into_iter()
            .filter_map(|file| file.into_path().ok())
            .collect();
        open(&app, paths);
    });
}

#[tauri::command]
pub fn pick_files(app: AppHandle) {
    pick(&app);
}

#[tauri::command(async)]
pub fn read_file(state: State<'_, Files>, id: u32) -> Result<Response, String> {
    let path = known(&state, id)?.path;
    let read = |path: &Path| -> io::Result<_> {
        // Taken first: a change while reading then counts as one by others.
        let stamp = stamp_of(path);
        Ok((stamp, fs::read(path)?))
    };
    let (stamp, bytes) =
        read(&path).map_err(|error| fill("The file could not be read: {0}", &error))?;
    if let Some(entry) = state.known.lock().unwrap().get_mut(&id) {
        entry.stamp = stamp;
    }
    Ok(Response::new(bytes))
}

fn known(state: &Files, id: u32) -> Result<Known, String> {
    let known = state.known.lock().unwrap().get(&id).cloned();
    known.ok_or(t("The file is no longer available.").into())
}

// ---- Saving --------------------------------------------------------------

#[tauri::command(async)]
pub fn save_file(request: Request<'_>, state: State<'_, Files>) -> Result<&'static str, String> {
    let id = header(&request, "file-id")
        .and_then(|value| value.parse().ok())
        .ok_or(t("Invalid data to save."))?;
    let force = header(&request, "force").as_deref() == Some("1");
    let bytes = body(&request)?;
    let Known { path, stamp } = known(&state, id)?;
    let now = stamp_of(&path);
    if !force && now.is_some() && now != stamp {
        return Ok("changed");
    }
    write(&path, &bytes).map_err(|error| fill("The file could not be written: {0}", &error))?;
    if let Some(entry) = state.known.lock().unwrap().get_mut(&id) {
        entry.stamp = stamp_of(&path);
    }
    Ok("saved")
}

/// The save panels of Linux do not add the ending by themselves. They have also
/// not asked about replacing the file that would be meant then.
fn with_extension(path: PathBuf, extension: &str) -> PathBuf {
    if path
        .extension()
        .is_some_and(|known| known.eq_ignore_ascii_case(extension))
    {
        return path;
    }
    let name = file_name(&path);
    let mut candidate = path.with_file_name(format!("{name}.{extension}"));
    let mut number = 2;
    while candidate.exists() {
        candidate = path.with_file_name(format!("{name} {number}.{extension}"));
        number += 1;
    }
    candidate
}

#[tauri::command(async)]
pub fn save_file_as(
    app: AppHandle,
    window: WebviewWindow,
    request: Request<'_>,
) -> Result<Option<FileRef>, String> {
    let bytes = body(&request)?;
    let name = header(&request, "file-name").unwrap_or_default();
    let extension = Path::new(&name)
        .extension()
        .and_then(|extension| extension.to_str())
        .filter(|extension| EXTENSIONS.contains(extension))
        .ok_or(t("Invalid data to save."))?
        .to_owned();
    let (sender, receiver) = mpsc::channel();
    app.dialog()
        .file()
        .set_parent(&window)
        .set_file_name(&name)
        .add_filter(extension.to_uppercase(), &[&extension])
        .save_file(move |chosen| {
            let _ = sender.send(chosen);
        });
    let Some(chosen) = receiver.recv().ok().flatten() else {
        return Ok(None);
    };
    let path = chosen.into_path().map_err(|error| error.to_string())?;
    let path = with_extension(path, &extension);
    write(&path, &bytes).map_err(|error| fill("The file could not be written: {0}", &error))?;
    remember(&app, &path);
    let stamp = stamp_of(&path);
    Ok(Some(register(&app, path, stamp)))
}

/// Asks where the PDF goes, beside the document at first. The file is written by
/// print::write_pdf; the page only learns its name.
#[tauri::command(async)]
pub fn choose_pdf(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Files>,
    name: String,
    id: Option<u32>,
) -> Option<String> {
    let mut dialog = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_file_name(&name)
        .add_filter("PDF", &["pdf"]);
    let document = id.and_then(|id| known(&state, id).ok());
    if let Some(folder) = document.as_ref().and_then(|file| file.path.parent()) {
        dialog = dialog.set_directory(folder);
    }
    let (sender, receiver) = mpsc::channel();
    dialog.save_file(move |chosen| {
        let _ = sender.send(chosen);
    });
    let path = receiver.recv().ok().flatten()?.into_path().ok()?;
    let path = with_extension(path, "pdf");
    let name = file_name(&path);
    *state.pdf.lock().unwrap() = Some(path);
    Some(name)
}

/// The chosen file, once: every PDF is asked about anew.
pub(crate) fn take_pdf_target(state: &Files) -> Result<PathBuf, String> {
    let target = state.pdf.lock().unwrap().take();
    target.ok_or(t("The file is no longer available.").into())
}

// ---- Recently opened -----------------------------------------------------

fn recent_paths(app: &AppHandle) -> Vec<PathBuf> {
    recents_file(app)
        .and_then(|file| fs::read(file).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn store_recents(app: &AppHandle, paths: &[PathBuf]) {
    let Some(file) = recents_file(app) else {
        return;
    };
    let folder = file.parent().map_or(Ok(()), fs::create_dir_all);
    let bytes = serde_json::to_vec(paths).unwrap_or_default();
    if let Err(error) = folder.and_then(|()| write(&file, &bytes)) {
        eprintln!("Saving the recent files failed: {error}");
    }
}

fn remember(app: &AppHandle, path: &Path) {
    let mut paths = recent_paths(app);
    paths.retain(|known| known != path);
    paths.insert(0, path.to_owned());
    paths.truncate(MAX_RECENTS);
    store_recents(app, &paths);
    #[cfg(target_os = "macos")]
    crate::note_recent(app, path);
}

fn key(path: &Path) -> String {
    let mut hasher = DefaultHasher::new();
    path.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

#[tauri::command(async)]
pub fn recents(app: AppHandle) -> Vec<Recent> {
    recent_paths(&app)
        .iter()
        .map(|path| Recent {
            key: key(path),
            name: file_name(path),
            folder: folder_name(&app, path),
        })
        .collect()
}

/// False when the file is gone; the list forgets it then.
#[tauri::command(async)]
pub fn open_recent(app: AppHandle, key: String) -> bool {
    let mut paths = recent_paths(&app);
    let Some(path) = paths.iter().find(|path| self::key(path) == key).cloned() else {
        return false;
    };
    if !path.is_file() {
        paths.retain(|known| *known != path);
        store_recents(&app, &paths);
        return false;
    }
    open(&app, vec![path]);
    true
}

#[tauri::command(async)]
pub fn clear_recents(app: AppHandle) {
    store_recents(&app, &[]);
}

#[cfg(test)]
mod tests {
    use super::{super::tests::folder, *};

    #[test]
    fn changes_by_others_show_in_the_stamp() {
        let folder = folder("stamp");
        let path = folder.join("a.docx");
        write(&path, b"one").unwrap();
        let before = stamp_of(&path);
        assert_eq!(before, stamp_of(&path));
        fs::write(&path, b"other").unwrap();
        assert_ne!(before, stamp_of(&path));
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_missing_ending_never_hits_an_existing_file() {
        let folder = folder("ending");
        let named = |name: &str| folder.join(name);
        assert_eq!(with_extension(named("a.DOCX"), "docx"), named("a.DOCX"));
        assert_eq!(with_extension(named("a.b"), "docx"), named("a.b.docx"));
        fs::write(named("a.docx"), b"").unwrap();
        assert_eq!(with_extension(named("a"), "docx"), named("a 2.docx"));
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn only_existing_documents_are_opened() {
        let folder = folder("kinds");
        for (name, expected) in [
            ("a.docx", true),
            ("b.DOC", true),
            ("c.odt", true),
            ("e.docm", true),
            ("f.dotx", true),
            ("d.sh", false),
        ] {
            fs::write(folder.join(name), b"").unwrap();
            assert_eq!(is_document(&folder.join(name)), expected, "{name}");
        }
        assert!(!is_document(Path::new("/does/not/exist.docx")));
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn relative_arguments_belong_to_the_calling_folder() {
        let folder = std::env::temp_dir();
        let absolute = folder.join("b.docx");
        let arguments = ["a.docx".into(), absolute.clone().into_os_string()];
        assert_eq!(
            from_arguments(arguments.into_iter(), &folder),
            [folder.join("a.docx"), absolute]
        );
    }

    #[test]
    fn a_file_keeps_its_number_whatever_way_it_is_named() {
        let folder = folder("number");
        for name in ["a.docx", "b.docx"] {
            fs::write(folder.join(name), "x").unwrap();
        }
        let file = |path: PathBuf| Known { path, stamp: None };
        let known = HashMap::from([
            (1, file(folder.join("a.docx"))),
            (2, file(folder.join("b.docx"))),
            (3, file(folder.join("a.docx"))),
        ]);
        let named = folder.join("..").join(folder.file_name().unwrap());
        assert_eq!(number_of(&known, &named.join("a.docx")), Some(3));
        assert_eq!(number_of(&known, &folder.join("b.docx")), Some(2));
        assert_eq!(number_of(&known, &folder.join("c.docx")), None);
    }
}
