//! The Kotlin half of the Android app: gen/android/…/DocumentsPlugin.kt. Its
//! commands answer to this side only; the page has no way to call them.

use serde::{de::DeserializeOwned, Serialize};
use serde_json::json;
use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    AppHandle, Manager, Wry,
};

struct Native(PluginHandle<Wry>);

pub fn plugin() -> TauriPlugin<Wry> {
    Builder::new("documents")
        .setup(|app, api| {
            let handle = api.register_android_plugin("com.alorak.alwrite", "DocumentsPlugin")?;
            app.manage(Native(handle));
            Ok(())
        })
        .build()
}

/// Waits for the answer, so never on the main thread, where Kotlin does its part.
pub fn call<T: DeserializeOwned>(
    app: &AppHandle,
    command: &str,
    payload: impl Serialize,
) -> Result<T, String> {
    let native = app.state::<Native>();
    native
        .0
        .run_mobile_plugin(command, payload)
        .map_err(|error| error.to_string())
}

/// For commands with nothing to tell but that it worked.
pub fn run(app: &AppHandle, command: &str, payload: impl Serialize) -> Result<(), String> {
    call::<serde::de::IgnoredAny>(app, command, payload).map(|_| ())
}

/// Leaves the app without ending it, like the back button on the first screen of any app.
#[tauri::command(async)]
pub fn leave(app: AppHandle) -> Result<(), String> {
    run(&app, "leave", json!({}))
}

/// The bars of the system lie around the page and take its colours.
#[tauri::command(async)]
pub fn set_theme(app: AppHandle, choice: String) -> Result<(), String> {
    run(&app, "bars", json!({ "dark": choice == "dark" }))
}
