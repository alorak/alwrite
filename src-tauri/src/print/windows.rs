use std::path::Path;

use tauri::{webview::PlatformWebview, WebviewWindow};
use webview2_com::{
    Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment6, ICoreWebView2_7},
    PrintToPdfCompletedHandler,
};
use windows_core::{Interface, HSTRING};

use super::Done;
use crate::language::t;

const POINTS_PER_INCH: f64 = 72.0;

pub fn write_pdf(
    _window: &WebviewWindow,
    webview: PlatformWebview,
    file: &Path,
    width: f64,
    height: f64,
    done: Done,
) {
    let handler = PrintToPdfCompletedHandler::create(Box::new(move |result, success| {
        done(match result {
            Ok(()) if success => Ok(()),
            Ok(()) => Err(t("The PDF could not be created.").into()),
            Err(error) => Err(error.to_string()),
        });
        Ok(())
    }));
    // A handler that is dropped unused closes its channel, which counts as a failure.
    if let Err(error) = start(&webview, file, width, height, &handler) {
        eprintln!("Writing the PDF failed: {error}");
    }
}

fn start(
    webview: &PlatformWebview,
    file: &Path,
    width: f64,
    height: f64,
    handler: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2PrintToPdfCompletedHandler,
) -> windows_core::Result<()> {
    // Safety: Tauri returns the live web view and calls this on its thread.
    unsafe {
        let settings = webview
            .environment()
            .cast::<ICoreWebView2Environment6>()?
            .CreatePrintSettings()?;
        settings.SetPageWidth(width / POINTS_PER_INCH)?;
        settings.SetPageHeight(height / POINTS_PER_INCH)?;
        // The page brings the margins of the document along.
        settings.SetMarginTop(0.0)?;
        settings.SetMarginBottom(0.0)?;
        settings.SetMarginLeft(0.0)?;
        settings.SetMarginRight(0.0)?;
        settings.SetShouldPrintBackgrounds(true)?;
        settings.SetShouldPrintHeaderAndFooter(false)?;
        webview
            .controller()
            .CoreWebView2()?
            .cast::<ICoreWebView2_7>()?
            .PrintToPdf(&HSTRING::from(file), &settings, handler)
    }
}
