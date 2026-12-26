//! The way to the language model. The key stays on this side: the page asks for
//! a path below the address in the settings, and only that server gets the key.

use std::{
    collections::{BTreeMap, HashMap},
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

use futures_util::{
    future::{AbortHandle, Abortable},
    StreamExt,
};
use reqwest::{
    header::{HeaderName, HeaderValue},
    redirect::Policy,
    Client, Method, Url,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{
    ipc::{Channel, InvokeResponseBody},
    AppHandle, Manager, State,
};

use crate::language::{fill, t};

#[derive(Clone, Copy, Default, PartialEq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Provider {
    #[default]
    Off,
    Claude,
    OpenAi,
    Gemini,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    provider: Provider,
    model: String,
    base_url: String,
}

/// What the page gets to see.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Visible {
    #[serde(flatten)]
    settings: Settings,
    has_key: bool,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Stored {
    #[serde(flatten)]
    settings: Settings,
    /// By provider and server, so that a new address never receives an old key.
    keys: BTreeMap<String, String>,
}

impl Settings {
    fn base(&self) -> Result<Url, String> {
        let address = match (self.base_url.trim(), self.provider) {
            (_, Provider::Off) => return Err(t("The assistant is not set up.").into()),
            ("", Provider::Claude) => "https://api.anthropic.com",
            ("", Provider::OpenAi) => "http://localhost:11434/v1",
            ("", Provider::Gemini) => "https://generativelanguage.googleapis.com/v1beta",
            (address, _) => address,
        };
        Url::parse(address)
            .ok()
            .filter(|url| matches!(url.scheme(), "http" | "https") && url.host().is_some())
            .ok_or(t("The address of the service is not valid.").into())
    }

    fn key_name(&self) -> Option<String> {
        let origin = self.base().ok()?.origin().ascii_serialization();
        Some(format!("{:?} {origin}", self.provider))
    }

    /// The page's path below the address, and nowhere else.
    fn url(&self, path: &str) -> Result<Url, String> {
        let invalid = || t("The address of the service is not valid.").to_string();
        let base = self.base()?;
        let folder = base.path().trim_end_matches('/').to_owned();
        if !path.starts_with('/') {
            return Err(invalid());
        }
        let mut text = base.clone();
        text.set_query(None);
        text.set_fragment(None);
        let text = text.as_str().trim_end_matches('/').to_owned() + path;
        let url = Url::parse(&text).map_err(|_| invalid())?;
        let inside = url.path().starts_with(&(folder + "/"));
        if url.origin() != base.origin() || !inside {
            return Err(invalid());
        }
        Ok(url)
    }
}

impl Stored {
    fn load(file: &Path) -> Self {
        fs::read(file)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    fn key(&self) -> Option<&String> {
        self.keys.get(&self.settings.key_name()?)
    }

    fn change(&mut self, settings: Settings, key: Option<String>) {
        self.settings = settings;
        if let (Some(key), Some(name)) = (key, self.settings.key_name()) {
            match key.trim() {
                "" => self.keys.remove(&name),
                key => self.keys.insert(name, key.into()),
            };
        }
    }

    fn visible(&self) -> Visible {
        Visible {
            settings: self.settings.clone(),
            has_key: self.key().is_some(),
        }
    }
}

/// Only the user's own account may read the keys.
fn store(file: &Path, stored: &Stored) -> std::io::Result<()> {
    use std::io::Write;
    file.parent().map_or(Ok(()), fs::create_dir_all)?;
    let staged = file.with_extension("tmp");
    let _ = fs::remove_file(&staged);
    let mut options = fs::File::options();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut output = options.open(&staged)?;
    output.write_all(&serde_json::to_vec_pretty(stored)?)?;
    output.sync_all()?;
    drop(output);
    fs::rename(&staged, file)
}

fn file(app: &AppHandle) -> Result<PathBuf, String> {
    let folder = app.path().app_config_dir();
    folder
        .map(|folder| folder.join("assistant.json"))
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn ai_settings(app: AppHandle) -> Result<Visible, String> {
    Ok(Stored::load(&file(&app)?).visible())
}

#[tauri::command(async)]
pub fn save_ai_settings(
    app: AppHandle,
    settings: Settings,
    key: Option<String>,
) -> Result<Visible, String> {
    if settings.provider != Provider::Off {
        settings.base()?;
    }
    let file = file(&app)?;
    let mut stored = Stored::load(&file);
    stored.change(settings, key);
    store(&file, &stored).map_err(|error| fill("The file could not be written: {0}", &error))?;
    Ok(stored.visible())
}

// ---- Requests --------------------------------------------------------------

#[derive(Default)]
pub struct Requests {
    client: std::sync::OnceLock<Client>,
    running: Mutex<HashMap<u32, AbortHandle>>,
}

impl Requests {
    fn client(&self) -> Result<Client, String> {
        if let Some(client) = self.client.get() {
            return Ok(client.clone());
        }
        let client = Client::builder();
        #[cfg(target_os = "android")]
        let client = client.tls_certs_only(
            webpki_root_certs::TLS_SERVER_ROOT_CERTS
                .iter()
                .filter_map(|cert| reqwest::Certificate::from_der(cert).ok()),
        );
        let client = client
            .user_agent("alwrite")
            // A redirect could carry the key to another server.
            .redirect(Policy::none())
            .connect_timeout(Duration::from_secs(20))
            // Between two pieces: models on the own computer take their time.
            .read_timeout(Duration::from_secs(600))
            .build()
            .map_err(|error| error.to_string())?;
        Ok(self.client.get_or_init(|| client).clone())
    }
}

/// Everything the services need besides the key is about the content or their version.
fn allowed(name: &str) -> bool {
    matches!(name, "accept" | "content-type") || name.starts_with("anthropic-")
}

fn key_header(provider: Provider, key: &str) -> Option<(&'static str, String)> {
    match provider {
        Provider::Off => None,
        Provider::Claude => Some(("x-api-key", key.into())),
        Provider::OpenAi => Some(("authorization", format!("Bearer {key}"))),
        Provider::Gemini => Some(("x-goog-api-key", key.into())),
    }
}

/// The whole chain: "error sending request" alone helps nobody.
fn reason(error: reqwest::Error) -> String {
    let error = error.without_url();
    let mut text = error.to_string();
    let mut source = std::error::Error::source(&error);
    while let Some(inner) = source {
        text = inner.to_string();
        source = inner.source();
    }
    fill("The service could not be reached: {0}", &text)
}

/// Sends `{status, headers}`, then the body in pieces, then `{end: true}`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn ai_request(
    app: AppHandle,
    state: State<'_, Requests>,
    id: u32,
    method: String,
    path: String,
    body: String,
    headers: HashMap<String, String>,
    channel: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    let stored = Stored::load(&file(&app)?);
    let url = stored.settings.url(&path)?;
    let method = match method.as_str() {
        "GET" => Method::GET,
        _ => Method::POST,
    };
    let mut request = state.client()?.request(method, url);
    for (name, value) in headers {
        let name = name.to_ascii_lowercase();
        if let (true, Ok(name), Ok(value)) = (
            allowed(&name),
            HeaderName::try_from(name.as_str()),
            HeaderValue::try_from(value),
        ) {
            request = request.header(name, value);
        }
    }
    if let Some((name, value)) = stored
        .key()
        .and_then(|key| key_header(stored.settings.provider, key))
    {
        let mut value = HeaderValue::try_from(value).map_err(|error| error.to_string())?;
        value.set_sensitive(true);
        request = request.header(name, value);
    }
    if !body.is_empty() {
        request = request.body(body);
    }

    let (handle, registration) = AbortHandle::new_pair();
    state.running.lock().unwrap().insert(id, handle);
    let work = async {
        let response = request.send().await.map_err(reason)?;
        let headers: HashMap<&str, &str> = response
            .headers()
            .iter()
            .filter_map(|(name, value)| Some((name.as_str(), value.to_str().ok()?)))
            .filter(|(name, _)| {
                matches!(
                    *name,
                    "content-type" | "retry-after" | "request-id" | "x-should-retry"
                )
            })
            .collect();
        let head = json!({ "status": response.status().as_u16(), "headers": headers });
        let send = |message| channel.send(message).map_err(|error| error.to_string());
        send(InvokeResponseBody::Json(head.to_string()))?;
        let mut pieces = response.bytes_stream();
        while let Some(piece) = pieces.next().await {
            send(InvokeResponseBody::Raw(piece.map_err(reason)?.to_vec()))?;
        }
        // Large pieces reach the page later than the answer of this command, so
        // the end has to stand in the same line.
        send(InvokeResponseBody::Json(json!({ "end": true }).to_string()))
    };
    let result = Abortable::new(work, registration).await;
    state.running.lock().unwrap().remove(&id);
    result.unwrap_or(Ok(()))
}

#[tauri::command]
pub fn ai_cancel(state: State<'_, Requests>, id: u32) {
    if let Some(handle) = state.running.lock().unwrap().remove(&id) {
        handle.abort();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings(provider: Provider, base_url: &str) -> Settings {
        Settings {
            provider,
            model: "m".into(),
            base_url: base_url.into(),
        }
    }

    #[test]
    fn a_path_never_leaves_the_configured_address() {
        let own = settings(Provider::OpenAi, "http://localhost:1234/v1/");
        assert_eq!(
            own.url("/models?x=1").unwrap().as_str(),
            "http://localhost:1234/v1/models?x=1"
        );
        for path in [
            "models",
            "/../admin",
            "/%2e%2e/admin",
            "//../../x",
            "@evil.example/",
        ] {
            assert!(own.url(path).is_err(), "{path}");
        }
        let claude = settings(Provider::Claude, "");
        assert_eq!(
            claude.url("/v1/messages").unwrap().as_str(),
            "https://api.anthropic.com/v1/messages"
        );
        for path in [".evil.example/", "@evil.example/", ":444/"] {
            assert!(claude.url(path).is_err(), "{path}");
        }
        assert!(settings(Provider::Off, "").url("/").is_err());
        assert!(settings(Provider::OpenAi, "file:///etc")
            .url("/passwd")
            .is_err());
    }

    #[test]
    fn a_key_stays_with_its_server() {
        let mut stored = Stored::default();
        stored.change(settings(Provider::Claude, ""), Some(" secret\n".into()));
        assert_eq!(stored.key().unwrap(), "secret");
        stored.change(settings(Provider::Claude, "https://other.example"), None);
        assert!(!stored.visible().has_key);
        stored.change(
            settings(Provider::OpenAi, "https://api.anthropic.com"),
            None,
        );
        assert!(!stored.visible().has_key);
        stored.change(
            settings(Provider::Claude, "https://api.anthropic.com/"),
            None,
        );
        assert!(stored.visible().has_key);
        stored.change(settings(Provider::Claude, ""), Some(String::new()));
        assert!(!stored.visible().has_key);
    }

    #[test]
    fn the_page_never_sees_a_key() {
        let mut stored = Stored::default();
        stored.change(settings(Provider::Gemini, ""), Some("secret".into()));
        let text = serde_json::to_string(&stored.visible()).unwrap();
        assert_eq!(
            text,
            r#"{"provider":"gemini","model":"m","baseUrl":"","hasKey":true}"#
        );
    }

    #[test]
    fn the_file_is_private_and_reads_back() {
        let folder = std::env::temp_dir().join(format!("alwrite-ai-{}", std::process::id()));
        let file = folder.join("assistant.json");
        let mut stored = Stored::default();
        stored.change(settings(Provider::OpenAi, ""), Some("secret".into()));
        store(&file, &stored).unwrap();
        store(&file, &stored).unwrap();
        assert_eq!(Stored::load(&file).key().unwrap(), "secret");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&file).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn the_page_cannot_replace_the_key() {
        assert!(allowed("anthropic-beta"));
        for name in [
            "authorization",
            "x-api-key",
            "x-goog-api-key",
            "host",
            "cookie",
        ] {
            assert!(!allowed(name), "{name}");
        }
    }
}
