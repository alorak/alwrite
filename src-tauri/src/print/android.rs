//! Prints the page as `@media print` shows it, through the print service of
//! Android. A PDF is what the same service would send to a printer.

use std::fs;

use serde_json::json;
use tauri::AppHandle;

use crate::{
    files::{self, Parcel},
    language::t,
    native,
};

/// Answers when the panel is closed: only then is the page free to change again.
#[tauri::command(async)]
pub fn print_page(app: AppHandle, width: f64, height: f64) -> Result<(), String> {
    native::run(&app, "print", json!({ "width": width, "height": height }))
}

/// Writes the page to the file chosen in choose_pdf.
#[tauri::command(async)]
pub fn write_pdf(app: AppHandle, width: f64, height: f64) -> Result<(), String> {
    files::deliver_pdf(&app, render(&app, width, height))
}

fn render(app: &AppHandle, width: f64, height: f64) -> Result<Vec<u8>, String> {
    let parcel = Parcel::new(app)?;
    let request = json!({ "path": parcel.path(), "width": width, "height": height });
    native::run(app, "pdf", request)?;
    let bytes = fs::read(parcel.path()).map_err(|error| error.to_string())?;
    if !bytes.starts_with(b"%PDF") {
        return Err(t("The PDF could not be created.").into());
    }
    Ok(bytes)
}
