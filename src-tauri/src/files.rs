//! The files the user works with. The page only receives numbers for them, so it
//! can never read or overwrite anything of its own choice. Computers name files
//! by paths, Android by addresses other apps hand out; the drafts are the same.

use std::{
    borrow::Cow,
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU32, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

#[cfg(target_os = "android")]
use base64::prelude::*;
use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    AppHandle, Manager, State,
};

use crate::language::{fill, t};

#[cfg(target_os = "android")]
mod android;
#[cfg(desktop)]
mod desktop;
#[cfg(target_os = "android")]
pub use android::*;
#[cfg(desktop)]
pub use desktop::*;

const MAX_RECENTS: usize = 12;

static NEXT_ID: AtomicU32 = AtomicU32::new(1);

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

#[tauri::command]
pub fn take_opened_files(state: State<'_, Files>) -> Vec<FileRef> {
    std::mem::take(&mut *state.waiting.lock().unwrap())
}

// ---- Reading and writing ---------------------------------------------------

fn header(request: &Request<'_>, name: &str) -> Option<String> {
    let value = request.headers().get(name)?.to_str().ok()?;
    Some(percent_decode_str(value).decode_utf8_lossy().into_owned())
}

fn body<'a>(request: &'a Request<'_>) -> Result<Cow<'a, [u8]>, String> {
    match request.body() {
        InvokeBody::Raw(bytes) if !bytes.is_empty() => Ok(bytes.into()),
        // Bytes as such do not get out of the page there.
        #[cfg(target_os = "android")]
        InvokeBody::Json(parcel) => parcel["base64"]
            .as_str()
            .and_then(|text| BASE64_STANDARD.decode(text).ok())
            .filter(|bytes| !bytes.is_empty())
            .map(Cow::Owned)
            .ok_or(t("Invalid data to save.").into()),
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
        .and_then(|()| write(&document, &bytes))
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

    pub(super) fn folder(name: &str) -> PathBuf {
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
    fn draft_names_cannot_leave_their_folder() {
        let folder = Path::new("/drafts");
        assert!(draft_file(folder, "3f2a-9c", "docx").is_ok());
        for key in ["", "../a", "a/b", "a.b", "ı"] {
            assert!(draft_file(folder, key, "docx").is_err(), "{key}");
        }
    }
}
