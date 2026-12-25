use std::{
    cell::{Cell, RefCell},
    ffi::c_void,
};

use objc2::{define_class, msg_send, rc::Retained, sel, AnyThread, DefinedClass, MainThreadMarker};
use objc2_app_kit::{
    NSPaperOrientation, NSPrintInfo, NSPrintOperation, NSPrintingPaginationMode, NSWindow,
};
use objc2_foundation::{NSCopying, NSObject, NSPoint, NSRect, NSSize};
use objc2_web_kit::WKWebView;
use tauri::WebviewWindow;

use crate::language::t;

type Done = Box<dyn FnOnce()>;

define_class!(
    // Safety: NSObject has no rules for subclasses, and there is no Drop.
    #[unsafe(super(NSObject))]
    #[name = "AlwritePrintDelegate"]
    #[ivars = Cell<Option<Done>>]
    struct Delegate;

    impl Delegate {
        #[unsafe(method(printOperationDidRun:success:contextInfo:))]
        fn did_run(&self, _operation: &NSPrintOperation, _success: bool, _context: *mut c_void) {
            if let Some(done) = self.ivars().take() {
                done();
            }
        }
    }
);

thread_local! {
    /// The operation does not keep its delegate alive.
    static DELEGATE: RefCell<Option<Retained<Delegate>>> = const { RefCell::new(None) };
}

pub fn show(
    window: &WebviewWindow,
    webview: *mut c_void,
    width: f64,
    height: f64,
    done: impl FnOnce() + 'static,
) -> Result<(), String> {
    let failed = || t("The print window could not be opened.").to_string();
    MainThreadMarker::new().ok_or_else(failed)?;
    let window = window.ns_window().map_err(|error| error.to_string())?;
    // Safety: Tauri returns the live window and web view, and this is the main thread.
    let (window, webview) = unsafe { (&*window.cast::<NSWindow>(), &*webview.cast::<WKWebView>()) };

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
    #[cfg(debug_assertions)]
    let to_file = save_to_file(&info);
    #[cfg(not(debug_assertions))]
    let to_file = false;

    let operation = unsafe { webview.printOperationWithPrintInfo(&info) };
    operation.setShowsPrintPanel(!to_file);
    operation.setShowsProgressPanel(!to_file);
    // Without a size of its own the view for printing stays empty.
    if let Some(view) = operation.view() {
        view.setFrame(NSRect::new(NSPoint::ZERO, NSSize::new(width, height)));
    }

    let delegate = Delegate::alloc().set_ivars(Cell::new(Some(Box::new(done) as Done)));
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
    Ok(())
}

/// Lets a development build print without a person: ALWRITE_PRINT_TO=/path/a.pdf
#[cfg(debug_assertions)]
fn save_to_file(info: &NSPrintInfo) -> bool {
    use objc2_app_kit::{NSPrintJobSavingURL, NSPrintSaveJob};
    use objc2_foundation::{NSString, NSURL};
    let Ok(path) = std::env::var("ALWRITE_PRINT_TO") else {
        return false;
    };
    unsafe {
        info.setJobDisposition(NSPrintSaveJob);
        let url = NSURL::fileURLWithPath(&NSString::from_str(&path));
        let settings = info.dictionary();
        let _: () = msg_send![&settings, setObject: &*url, forKey: NSPrintJobSavingURL];
    }
    true
}
