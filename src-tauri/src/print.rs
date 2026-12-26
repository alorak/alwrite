//! Prints the page, or writes it to a PDF file. macOS prints through its own
//! print panel; the web views of Windows and Linux bring one along, which the
//! page opens by itself. For a PDF every web view "prints" into a file.

use std::{fs, path::Path, sync::mpsc, time::Duration};

use tauri::{State, WebviewWindow};

use crate::{
    files::{self, Files},
    language::{fill, t},
};

#[cfg(target_os = "linux")]
#[path = "print/linux.rs"]
mod native;
#[cfg(target_os = "macos")]
#[path = "print/macos.rs"]
mod native;
#[cfg(windows)]
#[path = "print/windows.rs"]
mod native;

/// Told once whether it worked.
type Done = Box<dyn FnOnce(Result<(), String>) + Send>;

/// Longer than any document should take, so that a lost answer does not block printing for good.
const PATIENCE: Duration = Duration::from_secs(600);

/// Prints the page as `@media print` shows it, on paper of this size in points.
/// Answers when the panel is closed: only then is the page free to change again.
#[cfg(target_os = "macos")]
#[tauri::command(async)]
pub fn print_page(window: WebviewWindow, width: f64, height: f64) -> Result<(), String> {
    let (sender, receiver) = mpsc::channel();
    let target = window.clone();
    window
        .with_webview(move |webview| {
            let done: Done = Box::new(move |result| {
                let _ = sender.send(result);
            });
            native::show_panel(&target, webview, width, height, done);
        })
        .map_err(|error| error.to_string())?;
    receiver
        .recv()
        .map_err(|_| t("The print window could not be opened.").to_string())?
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn print_page(_window: WebviewWindow, _width: f64, _height: f64) -> Result<(), String> {
    Err("the page prints by itself".into())
}

/// Writes the page as `@media print` shows it to the file chosen in choose_pdf.
#[tauri::command(async)]
pub fn write_pdf(
    window: WebviewWindow,
    state: State<'_, Files>,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let target = files::take_pdf_target(&state)?;
    // Not beside the target: a failure must neither harm an older file nor leave anything there.
    let folder = std::env::temp_dir().join(format!("alwrite-pdf-{}", std::process::id()));
    let written = fs::create_dir_all(&folder)
        .map_err(|error| error.to_string())
        .and_then(|()| {
            let draft = folder.join("document.pdf");
            render(&window, &draft, width, height)?;
            fs::read(&draft).map_err(|error| error.to_string())
        });
    let _ = fs::remove_dir_all(&folder);
    let bytes = written?;
    if !bytes.starts_with(b"%PDF") {
        return Err(t("The PDF could not be created.").into());
    }
    files::write(&target, &bytes)
        .map_err(|error| fill("The file could not be written: {0}", &error))
}

fn render(window: &WebviewWindow, file: &Path, width: f64, height: f64) -> Result<(), String> {
    let (sender, receiver) = mpsc::channel();
    let target = window.clone();
    let file = file.to_owned();
    window
        .with_webview(move |webview| {
            let done: Done = Box::new(move |result| {
                let _ = sender.send(result);
            });
            native::write_pdf(&target, webview, &file, width, height, done);
        })
        .map_err(|error| error.to_string())?;
    receiver
        .recv_timeout(PATIENCE)
        .map_err(|_| t("The PDF could not be created.").to_string())?
}
