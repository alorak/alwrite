import { useEffect, useState } from "react";
import { Choices } from "../components/Settings";
import { t } from "../i18n";
import { aiSettings, DEFAULT_URLS, desktop, saveAiSettings, type AiSettings, type Provider } from "../platform";
import { listModels } from "./providers";

/** Chosen when the user has no other wish; the other services have no fixed name to rely on. */
const DEFAULT_MODELS: Record<Provider, string> = { off: "", claude: "claude-opus-5-6", openai: "", gemini: "" };

export function AssistantSettings() {
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [key, setKey] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  useEffect(() => { void aiSettings().then(setSettings, console.error); }, []);
  if (!settings) return null;

  const save = async (change: Partial<AiSettings>, newKey?: string) => {
    const next = { ...settings, ...change };
    setSettings(next);
    setMessage("");
    try { setSettings(await saveAiSettings({ provider: next.provider, model: next.model.trim(), baseUrl: next.baseUrl.trim() }, newKey)); }
    catch (error) { setMessage(String(error)); }
  };
  const { provider } = settings;
  const loadModels = async () => {
    if (provider === "off") return;
    try { const names = await listModels(provider); setModels(names); setMessage(names.length ? t("aiModelsFound", names.length) : t("noMatches")); }
    catch (error) { setMessage(t("aiFailed", error instanceof Error ? error.message : String(error))); }
  };
  return (
    <>
      <Choices<Provider> label={t("assistant")} value={provider} options={[["off", t("aiProviderOff")], ["claude", "Claude"], ["openai", "OpenAI / " + t("aiLocal")], ["gemini", "Gemini"]]}
        onChange={(value) => { setModels([]); setKey(""); if (value !== provider) void save({ provider: value, model: DEFAULT_MODELS[value], baseUrl: "" }); }} />
      {provider !== "off" && (
        <div className="assistant-settings">
          <label>{t("aiBaseUrl")}
            <input key={provider} type="url" defaultValue={settings.baseUrl} placeholder={DEFAULT_URLS[provider]} spellCheck={false} onBlur={(event) => { if (event.target.value !== settings.baseUrl) void save({ baseUrl: event.target.value }); }} />
            {provider === "openai" && <small>{t("aiBaseUrlHint")}</small>}
          </label>
          <label>{t("aiKey")}
            <span className="input-row">
              <input type="password" value={key} autoComplete="off" disabled={!desktop} placeholder={settings.hasKey ? t("aiKeySaved") : provider === "openai" ? t("aiKeyOptional") : ""} onChange={(event) => setKey(event.target.value)}
                onBlur={() => { if (key) void save({}, key).then(() => setKey("")); }} />
              {settings.hasKey && <button type="button" className="secondary-button small" onClick={() => void save({}, "")}>{t("aiKeyRemove")}</button>}
            </span>
            <small>{desktop ? t("aiKeyNote") : t("browserOnly")}</small>
          </label>
          <label>{t("aiModel")}
            <span className="input-row">
              <input key={provider + settings.model} list="models" defaultValue={settings.model} spellCheck={false} onBlur={(event) => { if (event.target.value !== settings.model) void save({ model: event.target.value }); }} />
              <button type="button" className="secondary-button small" onClick={() => void loadModels()}>{t("aiModelsLoad")}</button>
            </span>
            <datalist id="models">{models.map((name) => <option key={name} value={name} />)}</datalist>
            {provider === "claude" && <small>{t("aiFallbackNote")}</small>}
          </label>
          {models.length > 0 && <div className="model-list">{models.slice(0, 60).map((name) => <button key={name} type="button" className={name === settings.model ? "active" : ""} onClick={() => void save({ model: name })}>{name}</button>)}</div>}
        </div>
      )}
      {message && <p className="fine-print" role="status">{message}</p>}
    </>
  );
}
