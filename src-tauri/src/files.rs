use std::{
    collections::{hash_map::DefaultHasher, HashMap},
    fs::{self, File, Metadata},
    hash::{Hash, Hasher},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU32, Ordering},
        mpsc, Mutex,
    },
    time::{SystemTime, UNIX_EPOCH},
};

use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{
    ipc::{InvokeBody, Request, Response},
    AppHandle, Manager, State, WebviewWindow,
};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder};

use crate::{
    host_action,
    language::{fill, t},
    show_window,
};

const EXTENSIONS: [&str; 3] = ["docx", "doc", "odt"];
const MAX_RECENTS: usize = 12;

static NEXT_ID: AtomicU32 = AtomicU32::new(1);

// ---- Opening -------------------------------------------------------------

/// Files the user chose. The page only receives ids, so it can never read or
/// overwrite a path of its own.
#[derive(Default)]
pub struct Files {
    waiting: Mutex<Vec<FileRef>>,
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

#[derive(Clone, Serialize)]
pub struct FileRef {
    id: u32,
    name: String,
    folder: String,
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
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

#[tauri::command]
pub fn take_opened_files(state: State<'_, Files>) -> Vec<FileRef> {
    std::mem::take(&mut *state.waiting.lock().unwrap())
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

fn header(request: &Request<'_>, name: &str) -> Option<String> {
    let value = request.headers().get(name)?.to_str().ok()?;
    Some(percent_decode_str(value).decode_utf8_lossy().into_owned())
}

fn body<'a>(request: &'a Request<'_>) -> Result<&'a [u8], String> {
    match request.body() {
        InvokeBody::Raw(bytes) if !bytes.is_empty() => Ok(bytes),
        _ => Err(t("Invalid data to save.").into()),
    }
}

/// Completes the file beside the old one first, so that a full disk or a crash
/// never leaves half a document behind.
pub(crate) fn write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let folder = path.parent().unwrap_or(Path::new("."));
    let staged = folder.join(format!(
        ".{}.{}.tmp",
        file_name(path),
        NEXT_ID.fetch_add(1, Ordering::Relaxed)
    ));
    let written = File::options()
        .write(true)
        .create_new(true)
        .open(&staged)
        .and_then(|mut file| {
            file.write_all(bytes)?;
            file.sync_all()
        });
    if let Err(error) = written {
        let _ = fs::remove_file(&staged);
        // Some folders accept changes to their files but no new files.
        if error.kind() == io::ErrorKind::PermissionDenied && path.is_file() {
            return fs::write(path, bytes);
        }
        return Err(error);
    }
    if let Ok(old) = fs::metadata(path) {
        if old.permissions().readonly() {
            let _ = fs::remove_file(&staged);
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        let _ = fs::set_permissions(&staged, old.permissions());
    }
    replace(&staged, path).inspect_err(|_| {
        let _ = fs::remove_file(&staged);
    })
}

/// macOS carries tags, comments and dates over to the new file.
#[cfg(target_os = "macos")]
fn replace(staged: &Path, path: &Path) -> io::Result<()> {
    use objc2_foundation::{NSFileManager, NSFileManagerItemReplacementOptions, NSString, NSURL};
    if let (true, Some(old), Some(new)) = (path.exists(), path.to_str(), staged.to_str()) {
        let url = |path| NSURL::fileURLWithPath(&NSString::from_str(path));
        let replaced = NSFileManager::defaultManager()
            .replaceItemAtURL_withItemAtURL_backupItemName_options_resultingItemURL_error(
                &url(old),
                &url(new),
                None,
                NSFileManagerItemReplacementOptions::empty(),
                None,
            );
        if replaced.is_ok() {
            return Ok(());
        }
    }
    fs::rename(staged, path)
}

#[cfg(not(target_os = "macos"))]
fn replace(staged: &Path, path: &Path) -> io::Result<()> {
    fs::rename(staged, path)
}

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
    write(&path, bytes).map_err(|error| fill("The file could not be written: {0}", &error))?;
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
    write(&path, bytes).map_err(|error| fill("The file could not be written: {0}", &error))?;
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

#[derive(Serialize)]
pub struct Recent {
    key: String,
    name: String,
    folder: String,
}

fn recents_file(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_config_dir().ok()?.join("recent.json"))
}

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

// ---- Drafts --------------------------------------------------------------

/// Unsaved work, kept beside the settings until the document is saved or closed.
#[derive(Serialize, Deserialize)]
pub struct Draft {
    key: String,
    name: String,
    time: u64,
}

fn drafts_folder(app: &AppHandle) -> Result<PathBuf, String> {
    let folder = app.path().app_data_dir().map(|dir| dir.join("drafts"));
    folder.map_err(|error| error.to_string())
}

/// Drafts are nobody else's business, whatever the document itself allows.
fn private_folder(folder: &Path) -> io::Result<()> {
    fs::create_dir_all(folder)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(folder, fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

/// Keys become file names, so nothing but the page's own kind is accepted.
fn draft_file(folder: &Path, key: &str, extension: &str) -> Result<PathBuf, String> {
    let plain = |c: char| c.is_ascii_alphanumeric() || c == '-';
    if key.is_empty() || key.len() > 64 || !key.chars().all(plain) {
        return Err("invalid draft".into());
    }
    Ok(folder.join(format!("{key}.{extension}")))
}

#[tauri::command(async)]
pub fn save_draft(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let folder = drafts_folder(&app)?;
    let key = header(&request, "draft-key").unwrap_or_default();
    let time = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_millis() as u64);
    let draft = Draft {
        name: header(&request, "file-name").unwrap_or_default(),
        time,
        key,
    };
    let document = draft_file(&folder, &draft.key, "docx")?;
    let details = draft_file(&folder, &draft.key, "json")?;
    let bytes = body(&request)?;
    private_folder(&folder)
        .and_then(|()| write(&document, bytes))
        .and_then(|()| write(&details, &serde_json::to_vec(&draft).unwrap_or_default()))
        .map_err(|error| fill("The file could not be written: {0}", &error))
}

#[tauri::command(async)]
pub fn remove_draft(app: AppHandle, key: String) -> Result<(), String> {
    let folder = drafts_folder(&app)?;
    for extension in ["json", "docx"] {
        let _ = fs::remove_file(draft_file(&folder, &key, extension)?);
    }
    Ok(())
}

#[tauri::command(async)]
pub fn drafts(app: AppHandle) -> Result<Vec<Draft>, String> {
    let Ok(entries) = fs::read_dir(drafts_folder(&app)?) else {
        return Ok(Vec::new());
    };
    let mut drafts: Vec<Draft> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.extension()
                .is_some_and(|extension| extension == "json")
        })
        .filter_map(|path| serde_json::from_slice(&fs::read(path).ok()?).ok())
        .collect();
    drafts.sort_by_key(|draft| std::cmp::Reverse(draft.time));
    Ok(drafts)
}

#[tauri::command(async)]
pub fn read_draft(app: AppHandle, key: String) -> Result<Response, String> {
    let path = draft_file(&drafts_folder(&app)?, &key, "docx")?;
    fs::read(path)
        .map(Response::new)
        .map_err(|error| fill("The file could not be read: {0}", &error))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("alwrite-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(&folder).unwrap();
        folder
    }

    #[test]
    fn writing_replaces_the_file_and_leaves_nothing_else() {
        let folder = folder("write");
        let path = folder.join("Rapor ğ.docx");
        write(&path, b"one").unwrap();
        write(&path, b"three").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"three");
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 1);
        fs::remove_dir_all(folder).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn permissions_survive_and_read_only_files_stay_as_they_are() {
        use std::os::unix::fs::PermissionsExt;
        let folder = folder("permissions");
        let path = folder.join("a.docx");
        fs::write(&path, b"old").unwrap();
        let mode = |mode| fs::set_permissions(&path, fs::Permissions::from_mode(mode)).unwrap();
        mode(0o640);
        write(&path, b"new").unwrap();
        let now = fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!(now & 0o777, 0o640);
        mode(0o440);
        assert!(write(&path, b"newer").is_err());
        assert_eq!(fs::read(&path).unwrap(), b"new");
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 1);
        fs::remove_dir_all(folder).unwrap();
    }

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

    #[test]
    fn draft_names_cannot_leave_their_folder() {
        let folder = Path::new("/drafts");
        assert!(draft_file(folder, "3f2a-9c", "docx").is_ok());
        for key in ["", "../a", "a/b", "a.b", "ı"] {
            assert!(draft_file(folder, key, "docx").is_err(), "{key}");
        }
    }
}
