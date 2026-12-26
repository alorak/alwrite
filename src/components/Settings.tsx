import { useEffect, useState, type ReactNode } from "react";
import { setUi } from "../actions";
import { AssistantSettings } from "../ai/AssistantSettings";
import { t } from "../i18n";
import { appVersion, isAndroid, openUrl } from "../platform";
import { changeSettings, useSettings } from "../settings";
import { Dialog } from "./Dialogs";

export function Choices<T extends string>({ label, value, options, onChange, hint }: { label: string; value: T; options: [T, string][]; onChange: (value: T) => void; hint?: ReactNode }) {
  return (
    <fieldset className="setting">
      <legend>{label}</legend>
      <div className="pill-tabs">{options.map(([id, text]) => <button key={id} type="button" className={id === value ? "active" : ""} aria-pressed={id === value} onClick={() => onChange(id)}>{text}</button>)}</div>
      {hint && <small>{hint}</small>}
    </fieldset>
  );
}

const close = () => setUi({ panel: null });

export function SettingsDialog() {
  const settings = useSettings();
  return (
    <Dialog eyebrow={t("settingsEyebrow")} title={t("settings")} onClose={close}>
      <Choices label={t("openMode")} value={settings.openMode} options={[["edit", t("edit")], ["view", t("view")]]} onChange={(openMode) => changeSettings({ openMode })} hint={t("openModeHint")} />
      <Choices label={t("theme")} value={settings.theme} options={[["system", t("system")], ["light", t("themeLight")], ["dark", t("themeDark")]]} onChange={(theme) => changeSettings({ theme })} />
      <Choices label={t("language")} value={settings.language} options={[["system", t("system")], ["tr", "Türkçe"], ["en", "English"]]} onChange={(language) => changeSettings({ language })} />
      <div className="setting">
        <label htmlFor="author">{t("author")}</label>
        <input id="author" type="text" defaultValue={settings.author} maxLength={100} autoComplete="off" spellCheck={false} onBlur={(event) => changeSettings({ author: event.target.value.trim() })} />
        <small>{t("authorHint")}</small>
      </div>
      <AssistantSettings />
    </Dialog>
  );
}

/** Google Play wants it inside the app too. */
const PRIVACY = "https://github.com/alorak/alwrite/blob/main/PRIVACY.md";

export function AboutDialog() {
  const [version, setVersion] = useState("");
  const [licenses, setLicenses] = useState("");
  useEffect(() => { void appVersion().then(setVersion, console.error); }, []);
  const showLicenses = () => void fetch("/licenses.txt").then((response) => response.text()).then(setLicenses, console.error);
  return (
    <Dialog title="alwrite" eyebrow={version && t("version", version).toLocaleUpperCase(document.documentElement.lang)} onClose={close}>
      <p>{t("aboutText")}</p>
      <p className="fine-print">{t("licenses")}</p>
      {licenses && <pre className="licenses" tabIndex={0}>{licenses}</pre>}
      <div className="dialog-actions">{!licenses && <button type="button" className="text-button" onClick={showLicenses}>{t("showLicenses")}</button>}{isAndroid && <button type="button" className="text-button" onClick={() => void openUrl(PRIVACY)}>{t("privacy")}</button>}<button type="button" className="secondary-button" onClick={() => void openUrl("https://github.com/alorak/alwrite")}>{t("website")}</button></div>
    </Dialog>
  );
}
