//! macOS prints through its own print panel; the web views of Windows and Linux
//! bring one along, which the page opens by itself.

use tauri::WebviewWindow;

/// Prints the page as `@media print` shows it, on paper of this size in points.
/// Answers when the panel is closed: only then is the page free to change again.
#[cfg(target_os = "macos")]
#[tauri::command(async)]
pub fn print_page(window: WebviewWindow, width: f64, height: f64) -> Result<(), String> {
    use crate::language::t;
    let (sender, receiver) = std::sync::mpsc::channel();
    let target = window.clone();
    window
        .with_webview(move |webview| {
            let done = sender.clone();
            let result = native::show(&target, webview.inner(), width, height, move || {
                let _ = done.send(Ok(()));
            });
            if let Err(error) = result {
                let _ = sender.send(Err(error));
            }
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

#[cfg(target_os = "macos")]
mod native;
