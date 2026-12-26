use serde_json::Value;
#[cfg(target_os = "macos")]
use tauri::menu::HELP_SUBMENU_ID;
use tauri::{
    menu::{IsMenuItem, Menu, MenuBuilder, MenuItem, SubmenuBuilder},
    AppHandle, Wry,
};

use crate::{files, host_action, language::t, links, request_close, show_window};

const WEBSITE: &str = "https://github.com/alorak/alwrite";

/// Entries that only trigger the matching action inside the page (src/actions.ts).
const PAGE_ACTIONS: &[&str] = &[
    "about",
    "assistant",
    "close",
    "export-pdf",
    "fit-width",
    "new",
    "page-setup",
    "password",
    "print",
    "redo",
    "save",
    "save-as",
    "search",
    "select-all",
    "settings",
    "toggle-mode",
    "undo",
    "word-count",
    "zoom-in",
    "zoom-out",
    "zoom-reset",
];

pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let item = |id: &str, text: &str, keys: Option<&str>| {
        MenuItem::with_id(app, format!("menu:{id}"), text, true, keys)
    };

    #[cfg(target_os = "macos")]
    let application = SubmenuBuilder::new(app, "alwrite")
        .item(&item("about", t("About alwrite"), None)?)
        .separator()
        .item(&item("settings", t("Settings…"), Some("CmdOrCtrl+,"))?)
        .separator()
        .hide_with_text(t("Hide alwrite"))
        .hide_others_with_text(t("Hide Others"))
        .show_all_with_text(t("Show All"))
        .separator()
        .item(&item("quit", t("Quit alwrite"), Some("CmdOrCtrl+Q"))?)
        .build()?;
    let file = SubmenuBuilder::new(app, t("File"))
        .item(&item("new", t("New"), Some("CmdOrCtrl+N"))?)
        .item(&item("open", t("Open…"), Some("CmdOrCtrl+O"))?)
        .separator()
        .item(&item("save", t("Save"), Some("CmdOrCtrl+S"))?)
        .item(&item("save-as", t("Save As…"), Some("CmdOrCtrl+Shift+S"))?)
        .item(&item(
            "export-pdf",
            t("Export as PDF…"),
            Some("CmdOrCtrl+Shift+P"),
        )?)
        .separator()
        .item(&item("page-setup", t("Page Setup…"), None)?)
        .item(&item("password", t("Password…"), None)?)
        .item(&item("print", t("Print…"), Some("CmdOrCtrl+P"))?)
        .separator()
        .item(&item("close", t("Close"), Some("CmdOrCtrl+W"))?);
    #[cfg(not(target_os = "macos"))]
    let file = file
        .item(&item("settings", t("Settings…"), Some("CmdOrCtrl+,"))?)
        .separator()
        .item(&item("quit", t("Quit"), Some("CmdOrCtrl+Q"))?);
    let file = file.build()?;
    // The editor keeps its own history, so undoing is left to the page. Without
    // these entries macOS would not pass on the shortcuts for copying and pasting.
    #[cfg(target_os = "macos")]
    let edit = SubmenuBuilder::new(app, t("Edit"))
        .item(&item("undo", t("Undo"), Some("CmdOrCtrl+Z"))?)
        .item(&item("redo", t("Redo"), Some("CmdOrCtrl+Shift+Z"))?)
        .separator()
        .cut_with_text(t("Cut"))
        .copy_with_text(t("Copy"))
        .paste_with_text(t("Paste"))
        .item(&item("select-all", t("Select All"), Some("CmdOrCtrl+A"))?);
    // Elsewhere a menu would swallow these keys, also inside text fields.
    #[cfg(not(target_os = "macos"))]
    let edit = SubmenuBuilder::new(app, t("Edit"))
        .item(&item("undo", t("Undo"), None)?)
        .item(&item("redo", t("Redo"), None)?)
        .separator()
        .item(&item("select-all", t("Select All"), None)?);
    let edit = edit
        .separator()
        .item(&item("search", t("Find…"), Some("CmdOrCtrl+F"))?)
        .build()?;
    let view = SubmenuBuilder::new(app, t("View"))
        .item(&item(
            "toggle-mode",
            t("Edit or View"),
            Some("CmdOrCtrl+Shift+E"),
        )?)
        .item(&item("assistant", t("Assistant"), None)?)
        .item(&item("word-count", t("Word Count…"), None)?)
        .separator()
        .item(&item("zoom-in", t("Zoom In"), Some("CmdOrCtrl+="))?)
        .item(&item("zoom-out", t("Zoom Out"), Some("CmdOrCtrl+-"))?)
        .item(&item("zoom-reset", t("Actual Size"), Some("CmdOrCtrl+0"))?)
        .item(&item("fit-width", t("Fit Width"), None)?)
        .separator();
    #[cfg(target_os = "macos")]
    let view = view.fullscreen_with_text(t("Full Screen"));
    #[cfg(not(target_os = "macos"))]
    let view = view.item(&item("fullscreen", t("Full Screen"), Some("F11"))?);
    let view = view.build()?;
    #[cfg(target_os = "macos")]
    let window = SubmenuBuilder::new(app, t("Window"))
        .minimize_with_text(t("Minimize"))
        .maximize_with_text(t("Zoom"))
        .build()?;

    // This id lets macOS add its menu search field.
    #[cfg(target_os = "macos")]
    let help = SubmenuBuilder::with_id(app, HELP_SUBMENU_ID, t("Help"));
    #[cfg(not(target_os = "macos"))]
    let help = SubmenuBuilder::new(app, t("Help"));
    let help = help
        .item(&item("website", "alwrite – GitHub", None)?)
        .item(&item("about", t("About"), None)?)
        .build()?;

    #[cfg(target_os = "macos")]
    let menus: [&dyn IsMenuItem<Wry>; 6] = [&application, &file, &edit, &view, &window, &help];
    #[cfg(not(target_os = "macos"))]
    let menus: [&dyn IsMenuItem<Wry>; 4] = [&file, &edit, &view, &help];
    MenuBuilder::new(app).items(&menus).build()
}

pub fn handle(app: &AppHandle, id: &str) {
    let Some(action) = id.strip_prefix("menu:") else {
        return;
    };
    match action {
        "open" => files::pick(app),
        "quit" => request_close(app),
        "website" => {
            if let Err(error) = links::open_url(app.clone(), WEBSITE.into()) {
                eprintln!("Opening the website failed: {error}");
            }
        }
        #[cfg(not(target_os = "macos"))]
        "fullscreen" => crate::toggle_fullscreen(app),
        _ if PAGE_ACTIONS.contains(&action) => {
            show_window(app);
            host_action(app, action, Value::String("menu".into()));
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_page_knows_every_action() {
        let page = include_str!("../../src/actions.ts");
        for action in PAGE_ACTIONS {
            assert!(page.contains(&format!("\"{action}\"")), "{action}");
        }
    }
}
