use std::{cell::RefCell, path::Path};

use gtk::{glib, PageOrientation, PageSetup, PaperSize, PrintSettings, Unit};
use tauri::{webview::PlatformWebview, WebviewWindow};
use webkit2gtk::{PrintOperation, PrintOperationExt};

use super::Done;

pub fn write_pdf(
    _window: &WebviewWindow,
    webview: PlatformWebview,
    file: &Path,
    width: f64,
    height: f64,
    done: Done,
) {
    let uri = match glib::filename_to_uri(file, None) {
        Ok(uri) => uri,
        Err(error) => return done(Err(error.to_string())),
    };
    // GTK's printer for files, which WebKit looks up by the name shown to the user.
    let settings = PrintSettings::new();
    settings.set_printer(&glib::dgettext(Some("gtk30"), "Print to File"));
    settings.set(&gtk::PRINT_SETTINGS_OUTPUT_FILE_FORMAT, Some("pdf"));
    settings.set(&gtk::PRINT_SETTINGS_OUTPUT_URI, Some(&uri));

    // The page brings the margins of the document along.
    let setup = PageSetup::new();
    setup.set_orientation(PageOrientation::Portrait);
    let paper = PaperSize::new_custom("alwrite", "alwrite", width, height, Unit::Points);
    setup.set_paper_size(&paper);
    setup.set_top_margin(0.0, Unit::Points);
    setup.set_bottom_margin(0.0, Unit::Points);
    setup.set_left_margin(0.0, Unit::Points);
    setup.set_right_margin(0.0, Unit::Points);

    let operation = PrintOperation::new(&webview.inner());
    operation.set_print_settings(&settings);
    operation.set_page_setup(&setup);
    let failure = std::rc::Rc::new(RefCell::new(None));
    let noted = failure.clone();
    operation.connect_failed(move |_, error| {
        *noted.borrow_mut() = Some(error.to_string());
    });
    // "finished" also follows a failure. Until then the operation keeps itself alive here.
    let ending = RefCell::new(Some((done, operation.clone())));
    operation.connect_finished(move |_| {
        if let Some((done, _operation)) = ending.take() {
            done(failure.take().map_or(Ok(()), Err));
        }
    });
    operation.print();
}
