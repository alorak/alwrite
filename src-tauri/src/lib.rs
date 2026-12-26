mod ai;
mod files;
mod language;
mod links;
#[cfg(desktop)]
mod menu;
#[cfg(target_os = "android")]
mod native;
#[cfg_attr(target_os = "android", path = "print/android.rs")]
mod print;

#[cfg(desktop)]
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
#[cfg(target_os = "macos")]
use tauri::RunEvent;
use tauri::{AppHandle, Emitter};
#[cfg(desktop)]
use tauri::{Manager, Theme, WebviewWindow, WindowEvent};
#[cfg(desktop)]
use tauri_plugin_window_state::StateFlags;

pub(crate) const MAIN_WINDOW: &str = "main";

/// Everything native reaches the page through this one event.
pub(crate) fn host_action(app: &AppHandle, action: &str, data: Value) {
    let _ = app.emit_to(
        MAIN_WINDOW,
        "host-action",
        json!({ "action": action, "data": data }),
    );
}

#[cfg(desktop)]
pub(crate) fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// macOS has its own full screen menu entry; elsewhere there is none.
#[cfg(all(desktop, not(target_os = "macos")))]
pub(crate) fn toggle_fullscreen(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.set_fullscreen(!window.is_fullscreen().unwrap_or(false));
    }
}

/// The document also appears in the Dock menu and under the Apple menu.
#[cfg(target_os = "macos")]
pub(crate) fn note_recent(app: &AppHandle, path: &std::path::Path) {
    use objc2_app_kit::NSDocumentController;
    use objc2_foundation::{NSString, NSURL};
    let Some(path) = path.to_str().map(str::to_owned) else {
        return;
    };
    let _ = app.run_on_main_thread(move || {
        if let Some(main_thread) = objc2::MainThreadMarker::new() {
            let url = NSURL::fileURLWithPath(&NSString::from_str(&path));
            NSDocumentController::sharedDocumentController(main_thread)
                .noteNewRecentDocumentURL(&url);
        }
    });
}

/// Set once the page has taken over the question about unsaved changes.
#[cfg(desktop)]
#[derive(Default)]
struct Closing(AtomicBool);

/// The page asks about unsaved changes and then quits. One that no longer
/// answers must not keep the window open; its drafts are kept.
#[cfg(desktop)]
pub(crate) fn request_close(app: &AppHandle) {
    show_window(app);
    app.state::<Closing>().0.store(false, Ordering::SeqCst);
    host_action(app, "close-app", Value::Null);
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(3));
        if !app.state::<Closing>().0.load(Ordering::SeqCst) {
            app.exit(0);
        }
    });
}

#[cfg(desktop)]
#[tauri::command]
fn close_acknowledged(app: AppHandle) {
    app.state::<Closing>().0.store(true, Ordering::SeqCst);
}

#[cfg(desktop)]
#[tauri::command]
fn quit_now(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

/// Whether to bring the page back after macOS ended its process. A document that
/// crashes the page every time must not turn into an endless reload loop.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn may_recover(crashes: &mut Vec<Instant>, now: Instant) -> bool {
    crashes.retain(|earlier| now.duration_since(*earlier) < Duration::from_secs(60));
    crashes.push(now);
    crashes.len() <= 3
}

/// Anything but an explicit choice follows the system.
#[cfg(desktop)]
fn theme_from(choice: &str) -> Option<Theme> {
    match choice {
        "light" => Some(Theme::Light),
        "dark" => Some(Theme::Dark),
        _ => None,
    }
}

#[cfg(desktop)]
#[tauri::command]
fn set_theme(window: WebviewWindow, choice: String) -> Result<(), String> {
    window
        .set_theme(theme_from(&choice))
        .map_err(|error| error.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = on_desktop(builder);
    #[cfg(target_os = "android")]
    let builder = on_android(builder);
    let app = builder
        .manage(files::Files::default())
        .manage(ai::Requests::default())
        .plugin(links::guard())
        .plugin(tauri_plugin_opener::init())
        .build(tauri::generate_context!())
        .expect("alwrite could not start");

    app.run(|_app, _event| match _event {
        #[cfg(target_os = "macos")]
        RunEvent::Opened { urls } => {
            let paths = urls
                .iter()
                .filter_map(|url| url.to_file_path().ok())
                .collect();
            files::open(_app, paths);
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show_window(_app),
        _ => {}
    });
}

/// The window is all there is on Android: no menu, no second launch, nothing to close.
#[cfg(target_os = "android")]
fn on_android(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    builder
        .plugin(native::plugin())
        .invoke_handler(tauri::generate_handler![
            files::pick_files,
            files::take_opened_files,
            files::read_file,
            files::save_file,
            files::save_file_as,
            files::choose_pdf,
            files::recents,
            files::open_recent,
            files::clear_recents,
            files::keep_session,
            files::last_session,
            files::save_draft,
            files::remove_draft,
            files::drafts,
            files::read_draft,
            ai::ai_settings,
            ai::save_ai_settings,
            ai::ai_request,
            ai::ai_cancel,
            links::open_url,
            language::set_language,
            print::print_page,
            print::write_pdf,
            native::set_theme,
            native::leave,
            app_version
        ])
        .setup(|app| {
            language::restore(app.handle());
            files::listen(app.handle());
            Ok(())
        })
}

#[cfg(desktop)]
fn on_desktop(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    // Under memory pressure macOS ends the page process, which leaves a blank window.
    #[cfg(target_os = "macos")]
    let builder = {
        let crashes = std::sync::Mutex::new(Vec::new());
        builder.on_web_content_process_terminate(move |webview| {
            if may_recover(&mut crashes.lock().unwrap(), Instant::now()) {
                let _ = webview.reload();
            }
        })
    };
    // A second launch only passes its files to the first one. This has to be the
    // first plugin. macOS reuses the running app by itself, except for another copy of it.
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, folder| {
        show_window(app);
        files::open(
            app,
            files::from_arguments(args.into_iter().skip(1).map(Into::into), folder.as_ref()),
        );
    }));
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::all() & !StateFlags::VISIBLE)
                .build(),
        )
        .manage(Closing::default())
        .invoke_handler(tauri::generate_handler![
            files::pick_files,
            files::take_opened_files,
            files::read_file,
            files::save_file,
            files::save_file_as,
            files::choose_pdf,
            files::recents,
            files::open_recent,
            files::clear_recents,
            files::save_draft,
            files::remove_draft,
            files::drafts,
            files::read_draft,
            ai::ai_settings,
            ai::save_ai_settings,
            ai::ai_request,
            ai::ai_cancel,
            links::open_url,
            language::set_language,
            print::print_page,
            print::write_pdf,
            set_theme,
            app_version,
            close_acknowledged,
            quit_now
        ])
        .setup(|app| {
            language::restore(app.handle());
            app.set_menu(menu::build(app.handle())?)?;
            // macOS delivers files as an event; elsewhere they are arguments.
            #[cfg(not(target_os = "macos"))]
            files::open(
                app.handle(),
                files::from_arguments(
                    std::env::args_os().skip(1),
                    &std::env::current_dir().unwrap_or_default(),
                ),
            );
            Ok(())
        })
        .on_menu_event(|app, event| menu::handle(app, event.id().as_ref()))
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                request_close(window.app_handle());
            }
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recovery_stops_after_repeated_crashes_and_resumes_later() {
        let start = Instant::now();
        let after = |seconds| start + Duration::from_secs(seconds);
        let mut crashes = Vec::new();
        assert!(may_recover(&mut crashes, after(0)));
        assert!(may_recover(&mut crashes, after(5)));
        assert!(may_recover(&mut crashes, after(10)));
        assert!(!may_recover(&mut crashes, after(15)));
        assert!(may_recover(&mut crashes, after(90)));
    }
}
