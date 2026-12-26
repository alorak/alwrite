//! Files on Android have no paths. Other apps hand out addresses (content://…)
//! and lend the right to read and sometimes to write what is behind them. The
//! bytes travel through a file in the app's own cache, copied by Kotlin.

use std::{
    collections::{hash_map::DefaultHasher, HashMap},
    hash::{Hash, Hasher},
    sync::Mutex,
};

use serde::de::DeserializeOwned;
use serde_json::{json, Value};
use tauri::ipc::{Channel, InvokeResponseBody};

use super::*;
use crate::{host_action, native};

/// The files the page knows, by number.
#[derive(Default)]
pub struct Files {
    pub(super) waiting: Mutex<Vec<FileRef>>,
    known: Mutex<HashMap<u32, Document>>,
    /// Where the next PDF goes.
    pdf: Mutex<Option<Document>>,
}

/// What Kotlin finds out about an address.
#[derive(Clone, Default, PartialEq, Debug, Serialize, Deserialize)]
#[serde(default)]
struct Document {
    uri: String,
    name: String,
    folder: String,
    writable: bool,
    /// The right to it outlives the app, so it may stand among the recent files.
    lasting: bool,
    /// Both are 0 when the other app does not tell, or not reliably.
    modified: u64,
    size: u64,
}

impl Document {
    fn changed_since(&self, before: &Document) -> bool {
        let told = self.modified != 0 && before.modified != 0;
        told && (self.modified, self.size) != (before.modified, before.size)
    }
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Arrival {
    files: Vec<Document>,
}

// ---- Opening -------------------------------------------------------------

/// Listens to what other apps send, from the start of the app until its end.
pub fn listen(app: &AppHandle) {
    // Left behind if the app was ended on the way.
    if let Ok(folder) = parcels(app) {
        let _ = fs::remove_dir_all(folder);
    }
    let handle = app.clone();
    let channel = Channel::<Value>::new(move |body| {
        let arrival: Arrival = match body {
            InvokeResponseBody::Json(text) => serde_json::from_str(&text).unwrap_or_default(),
            InvokeResponseBody::Raw(_) => return Ok(()),
        };
        let app = handle.clone();
        // Kotlin waits for nothing here, and must not be waited for.
        std::thread::spawn(move || open(&app, arrival.files));
        Ok(())
    });
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(error) = native::run(&app, "watch", json!({ "channel": channel })) {
            eprintln!("Listening to other apps failed: {error}");
        }
    });
}

fn file_ref(id: u32, document: &Document) -> FileRef {
    FileRef {
        id,
        name: document.name.clone(),
        folder: document.folder.clone(),
    }
}

/// A file that is already open keeps its number, so that the page finds it again.
fn register(app: &AppHandle, document: Document) -> FileRef {
    let state = app.state::<Files>();
    let mut known = state.known.lock().unwrap();
    let id =
        number_of(&known, &document.uri).unwrap_or_else(|| NEXT_ID.fetch_add(1, Ordering::Relaxed));
    let file = file_ref(id, &document);
    let entry = known.entry(id).or_insert_with(|| document.clone());
    // The way it came this time may allow more than the last one.
    entry.writable |= document.writable;
    file
}

fn number_of(known: &HashMap<u32, Document>, uri: &str) -> Option<u32> {
    let same = known.iter().filter(|(_, document)| document.uri == uri);
    same.map(|(id, _)| *id).max()
}

fn open(app: &AppHandle, documents: Vec<Document>) {
    if documents.is_empty() {
        return;
    }
    for document in documents {
        remember(app, &document);
        let file = register(app, document);
        app.state::<Files>().waiting.lock().unwrap().push(file);
    }
    host_action(app, "open-files", Value::Null);
}

#[tauri::command(async)]
pub fn pick_files(app: AppHandle) -> Result<(), String> {
    let arrival: Arrival = native::call(&app, "pick", json!({}))?;
    open(&app, arrival.files);
    Ok(())
}

fn known(state: &Files, id: u32) -> Result<Document, String> {
    let known = state.known.lock().unwrap().get(&id).cloned();
    known.ok_or(t("The file is no longer available.").into())
}

fn parcels(app: &AppHandle) -> Result<PathBuf, String> {
    let folder = app.path().app_cache_dir().map(|dir| dir.join("parcels"));
    folder.map_err(|error| error.to_string())
}

/// A file of our own for the bytes on their way; gone when it is dropped.
pub(crate) struct Parcel(PathBuf);

impl Parcel {
    pub(crate) fn new(app: &AppHandle) -> Result<Self, String> {
        let folder = parcels(app)?;
        private_folder(&folder).map_err(|error| error.to_string())?;
        let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        Ok(Self(folder.join(id.to_string())))
    }

    pub(crate) fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for Parcel {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

#[tauri::command(async)]
pub fn read_file(app: AppHandle, state: State<'_, Files>, id: u32) -> Result<Response, String> {
    let failed = |error: String| fill("The file could not be read: {0}", &error);
    let uri = known(&state, id)?.uri;
    let parcel = Parcel::new(&app)?;
    let request = json!({ "uri": uri, "path": parcel.path() });
    // Described before it is copied: a change meanwhile then counts as one by others.
    let now: Document = native::call(&app, "read", request).map_err(failed)?;
    let bytes = fs::read(parcel.path()).map_err(|error| failed(error.to_string()))?;
    note(&state, id, &now);
    Ok(Response::new(bytes))
}

fn note(state: &Files, id: u32, now: &Document) {
    if let Some(entry) = state.known.lock().unwrap().get_mut(&id) {
        (entry.modified, entry.size) = (now.modified, now.size);
    }
}

// ---- Saving --------------------------------------------------------------

/// Other apps take the bytes as they come; nothing can be swapped into place as
/// on a computer. The page keeps a draft until this has worked.
fn send(app: &AppHandle, uri: &str, bytes: &[u8]) -> Result<Document, String> {
    let failed = |error: String| fill("The file could not be written: {0}", &error);
    let parcel = Parcel::new(app)?;
    write(parcel.path(), bytes).map_err(|error| failed(error.to_string()))?;
    let request = json!({ "uri": uri, "path": parcel.path() });
    native::call(app, "write", request).map_err(failed)
}

#[tauri::command(async)]
pub fn save_file(
    app: AppHandle,
    request: Request<'_>,
    state: State<'_, Files>,
) -> Result<&'static str, String> {
    let id = header(&request, "file-id")
        .and_then(|value| value.parse().ok())
        .ok_or(t("Invalid data to save."))?;
    let force = header(&request, "force").as_deref() == Some("1");
    let bytes = body(&request)?;
    let document = known(&state, id)?;
    // Without an answer the right to it is gone, or the file is; a new place helps in both cases.
    let now: Document = match native::call(&app, "describe", json!({ "uri": document.uri })) {
        Ok(now) if document.writable => now,
        _ => return Ok("read-only"),
    };
    if !force && now.changed_since(&document) {
        return Ok("changed");
    }
    let now = send(&app, &document.uri, &bytes)?;
    note(&state, id, &now);
    Ok("saved")
}

const TYPES: [(&str, &str); 6] = [
    (
        "docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ),
    ("docm", "application/vnd.ms-word.document.macroenabled.12"),
    (
        "dotx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.template",
    ),
    ("dotm", "application/vnd.ms-word.template.macroenabled.12"),
    ("odt", "application/vnd.oasis.opendocument.text"),
    ("pdf", "application/pdf"),
];

/// Asks for a place and makes an empty file there; none when the user gives up.
fn create(app: &AppHandle, name: &str) -> Result<Option<Document>, String> {
    let extension = Path::new(name).extension().and_then(|end| end.to_str());
    let (_, mime) = TYPES
        .iter()
        .find(|(known, _)| Some(*known) == extension)
        .ok_or(t("Invalid data to save."))?;
    let arrival: Arrival = native::call(app, "create", json!({ "name": name, "mime": mime }))?;
    Ok(arrival.files.into_iter().next())
}

#[tauri::command(async)]
pub fn save_file_as(app: AppHandle, request: Request<'_>) -> Result<Option<FileRef>, String> {
    let bytes = body(&request)?;
    let name = header(&request, "file-name").unwrap_or_default();
    let Some(document) = create(&app, &name)? else {
        return Ok(None);
    };
    let now = match send(&app, &document.uri, &bytes) {
        Ok(now) => now,
        Err(error) => {
            // Nobody wants the empty file that was made for it.
            let _ = native::run(&app, "remove", json!({ "uri": document.uri }));
            return Err(error);
        }
    };
    remember(&app, &document);
    let file = register(&app, document);
    note(&app.state::<Files>(), file.id, &now);
    Ok(Some(file))
}

#[tauri::command(async)]
pub fn choose_pdf(
    app: AppHandle,
    state: State<'_, Files>,
    name: String,
) -> Result<Option<String>, String> {
    let document = create(&app, &name)?;
    let name = document.as_ref().map(|document| document.name.clone());
    *state.pdf.lock().unwrap() = document;
    Ok(name)
}

/// Fills the file chosen in choose_pdf, or takes it away again when there is nothing for it.
pub(crate) fn deliver_pdf(app: &AppHandle, pdf: Result<Vec<u8>, String>) -> Result<(), String> {
    let target = app.state::<Files>().pdf.lock().unwrap().take();
    let uri = target.ok_or(t("The file is no longer available."))?.uri;
    let sent = pdf.and_then(|bytes| send(app, &uri, &bytes));
    if sent.is_err() {
        let _ = native::run(app, "remove", json!({ "uri": uri }));
    }
    sent.map(|_| ())
}

// ---- Recently opened -----------------------------------------------------

fn stored<T: DeserializeOwned>(file: Option<PathBuf>) -> Vec<T> {
    file.and_then(|file| fs::read(file).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn store(file: Option<PathBuf>, list: &[impl Serialize]) {
    let Some(file) = file else { return };
    let folder = file.parent().map_or(Ok(()), fs::create_dir_all);
    let bytes = serde_json::to_vec(list).unwrap_or_default();
    if let Err(error) = folder.and_then(|()| write(&file, &bytes)) {
        eprintln!("Saving a list of files failed: {error}");
    }
}

/// Android only lends a limited number of lasting rights, so unused ones go back.
fn release(app: &AppHandle, documents: &[Document]) {
    for document in documents {
        let _ = native::run(app, "release", json!({ "uri": document.uri }));
    }
}

fn remember(app: &AppHandle, document: &Document) {
    if !document.lasting {
        return;
    }
    let mut documents: Vec<Document> = stored(recents_file(app));
    documents.retain(|known| known.uri != document.uri);
    documents.insert(0, document.clone());
    let dropped = documents.split_off(documents.len().min(MAX_RECENTS));
    store(recents_file(app), &documents);
    release(app, &dropped);
}

fn key(uri: &str) -> String {
    let mut hasher = DefaultHasher::new();
    uri.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

#[tauri::command(async)]
pub fn recents(app: AppHandle) -> Vec<Recent> {
    stored(recents_file(&app))
        .into_iter()
        .map(|document: Document| Recent {
            key: key(&document.uri),
            name: document.name,
            folder: document.folder,
        })
        .collect()
}

/// False when the file is gone; the list forgets it then.
#[tauri::command(async)]
pub fn open_recent(app: AppHandle, key: String) -> bool {
    let mut documents: Vec<Document> = stored(recents_file(&app));
    let Some(at) = documents.iter().position(|one| self::key(&one.uri) == key) else {
        return false;
    };
    match native::call(&app, "describe", json!({ "uri": documents[at].uri })) {
        Ok(document) => {
            open(&app, vec![document]);
            true
        }
        Err(_) => {
            let gone = documents.remove(at);
            store(recents_file(&app), &documents);
            release(&app, &[gone]);
            false
        }
    }
}

#[tauri::command(async)]
pub fn clear_recents(app: AppHandle) {
    let documents: Vec<Document> = stored(recents_file(&app));
    store(recents_file(&app), &[] as &[Document]);
    release(&app, &documents);
}

// ---- After Android ended the app --------------------------------------------

/// A document as the page had it.
#[derive(Clone, Serialize, Deserialize)]
pub struct Open {
    /// Its number, if it belongs to a file.
    file: Option<u32>,
    name: String,
    format: String,
    /// Names its draft when there are unsaved changes.
    key: String,
    dirty: bool,
    active: bool,
}

#[derive(Serialize, Deserialize)]
struct Kept {
    #[serde(flatten)]
    open: Open,
    document: Option<Document>,
}

fn session_file(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_config_dir().ok()?.join("session.json"))
}

/// The page tells what is open whenever it leaves the screen.
#[tauri::command(async)]
pub fn keep_session(app: AppHandle, state: State<'_, Files>, documents: Vec<Open>) {
    let kept: Vec<Kept> = documents
        .into_iter()
        .map(|open| Kept {
            document: open.file.and_then(|id| known(&state, id).ok()),
            open,
        })
        .collect();
    store(session_file(&app), &kept);
}

/// What was open, if Android had ended the app in the background and now brings it back.
#[tauri::command(async)]
pub fn last_session(app: AppHandle) -> Vec<Open> {
    if !native::call(&app, "restored", json!({})).is_ok_and(|answer: Restored| answer.restored) {
        return Vec::new();
    }
    let kept: Vec<Kept> = stored(session_file(&app));
    kept.into_iter()
        .filter_map(|one| reopen(&app, one))
        .collect()
}

#[derive(Deserialize)]
struct Restored {
    restored: bool,
}

fn reopen(app: &AppHandle, Kept { open, document }: Kept) -> Option<Open> {
    let draft = draft_file(&drafts_folder(app).ok()?, &open.key, "docx").ok()?;
    let dirty = open.dirty && draft.is_file();
    let now = document.and_then(|before| {
        let uri = json!({ "uri": before.uri });
        let now: Document = native::call(app, "describe", uri).ok()?;
        // Unsaved work belongs to the file as it was; saving then notices what others changed.
        let (modified, size) = (before.modified, before.size);
        Some(match dirty {
            true => Document {
                modified,
                size,
                ..now
            },
            false => now,
        })
    });
    if !dirty && now.is_none() {
        return None;
    }
    let file = now.map(|document| register(app, document).id);
    Some(Open {
        file,
        dirty,
        ..open
    })
}
