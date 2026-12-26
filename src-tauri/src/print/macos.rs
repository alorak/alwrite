use std::{
    cell::{Cell, RefCell},
    ffi::c_void,
    path::Path,
};

use objc2::{define_class, msg_send, rc::Retained, sel, AnyThread, DefinedClass, MainThreadMarker};
use objc2_app_kit::{
    NSPaperOrientation, NSPrintInfo, NSPrintJobSavingURL, NSPrintOperation, NSPrintSaveJob,
    NSPrintingPaginationMode, NSWindow,
};
use objc2_foundation::{NSCopying, NSObject, NSPoint, NSRect, NSSize, NSString, NSURL};
use objc2_web_kit::WKWebView;
use tauri::{webview::PlatformWebview, WebviewWindow};

use super::Done;
use crate::language::t;

type Ended = Box<dyn FnOnce(bool)>;

define_class!(
    // Safety: NSObject has no rules for subclasses, and there is no Drop.
    #[unsafe(super(NSObject))]
    #[name = "AlwritePrintDelegate"]
    #[ivars = Cell<Option<Ended>>]
    struct Delegate;

    impl Delegate {
        #[unsafe(method(printOperationDidRun:success:contextInfo:))]
        fn did_run(&self, _operation: &NSPrintOperation, success: bool, _context: *mut c_void) {
            if let Some(done) = self.ivars().take() {
                done(success);
            }
        }
    }
);

thread_local! {
    /// The operation does not keep its delegate alive.
    static DELEGATE: RefCell<Option<Retained<Delegate>>> = const { RefCell::new(None) };
}

pub fn show_panel(
    window: &WebviewWindow,
    webview: PlatformWebview,
    width: f64,
    height: f64,
    done: Done,
) {
    // Lets a development build print without a person: ALWRITE_PRINT_TO=/path/a.pdf
    #[cfg(debug_assertions)]
    let file = std::env::var_os("ALWRITE_PRINT_TO").map(std::path::PathBuf::from);
    #[cfg(not(debug_assertions))]
    let file: Option<std::path::PathBuf> = None;
    // Closing the panel without printing is no failure.
    let ended = move |_| done(Ok(()));
    start(window, webview, file.as_deref(), width, height, ended);
}

pub fn write_pdf(
    window: &WebviewWindow,
    webview: PlatformWebview,
    file: &Path,
    width: f64,
    height: f64,
    done: Done,
) {
    let ended = move |success| {
        done(if success {
            Ok(())
        } else {
            Err(t("The PDF could not be created.").into())
        })
    };
    start(window, webview, Some(file), width, height, ended);
}

/// Shows the print panel, or without one prints into the file. A closure that is
/// dropped unused closes its channel, which the waiting side takes as a failure.
fn start(
    window: &WebviewWindow,
    webview: PlatformWebview,
    file: Option<&Path>,
    width: f64,
    height: f64,
    ended: impl FnOnce(bool) + 'static,
) {
    let (Some(_), Ok(window)) = (MainThreadMarker::new(), window.ns_window()) else {
        return;
    };
    // Safety: Tauri returns the live window and web view, and this is the main thread.
    let (window, webview) = unsafe {
        (
            &*window.cast::<NSWindow>(),
            &*webview.inner().cast::<WKWebView>(),
        )
    };

    // A copy, so choices made here do not leak into the shared settings.
    let info: Retained<NSPrintInfo> = NSPrintInfo::sharedPrintInfo().copy();
    // The page brings the margins of the document along.
    info.setTopMargin(0.0);
    info.setBottomMargin(0.0);
    info.setLeftMargin(0.0);
    info.setRightMargin(0.0);
    info.setHorizontallyCentered(false);
    info.setVerticallyCentered(false);
    info.setHorizontalPagination(NSPrintingPaginationMode::Automatic);
    info.setVerticalPagination(NSPrintingPaginationMode::Automatic);
    info.setOrientation(if width > height {
        NSPaperOrientation::Landscape
    } else {
        NSPaperOrientation::Portrait
    });
    info.setPaperSize(NSSize::new(width, height));
    if let Some(path) = file {
        // Safety: the key takes a URL.
        unsafe {
            info.setJobDisposition(NSPrintSaveJob);
            let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
            let settings = info.dictionary();
            let _: () = msg_send![&settings, setObject: &*url, forKey: NSPrintJobSavingURL];
        }
    }

    let operation = unsafe { webview.printOperationWithPrintInfo(&info) };
    operation.setShowsPrintPanel(file.is_none());
    operation.setShowsProgressPanel(file.is_none());
    // Without a size of its own the view for printing stays empty.
    if let Some(view) = operation.view() {
        view.setFrame(NSRect::new(NSPoint::ZERO, NSSize::new(width, height)));
    }

    let delegate = Delegate::alloc().set_ivars(Cell::new(Some(Box::new(ended) as Ended)));
    let delegate: Retained<Delegate> = unsafe { msg_send![super(delegate), init] };
    // A sheet on the window: WebKit draws in the background and needs this thread meanwhile.
    unsafe {
        operation.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
            window,
            Some(&delegate),
            Some(sel!(printOperationDidRun:success:contextInfo:)),
            std::ptr::null_mut(),
        );
    }
    DELEGATE.with(|kept| *kept.borrow_mut() = Some(delegate));
}
