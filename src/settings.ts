import { useSyncExternalStore } from "react";
import { setLanguage, systemLanguage, type Language } from "./i18n";
import { setNativeLanguage, setNativeTheme } from "./platform";

export interface Settings {
  language: Language | "system";
  theme: "system" | "light" | "dark";
  openMode: "edit" | "view";
  outline: boolean;
}

const KEY = "settings";
const DEFAULTS: Settings = { language: "system", theme: "system", openMode: "edit", outline: false };
const listeners = new Set<() => void>();
const dark = matchMedia("(prefers-color-scheme: dark)");

function load(): Settings {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings> }; } catch { return DEFAULTS; }
}

let settings = load();
let isDark = false;

function apply() {
  isDark = settings.theme === "dark" || (settings.theme === "system" && dark.matches);
  document.documentElement.dataset.theme = isDark ? "dark" : "light";
  const language = settings.language === "system" ? systemLanguage() : settings.language;
  setLanguage(language);
  void setNativeLanguage(language).catch(console.error);
  void setNativeTheme(settings.theme).catch(console.error);
}

export function changeSettings(change: Partial<Settings>) {
  settings = { ...settings, ...change };
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* Lasts until the app is closed. */ }
  apply();
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };
export const getSettings = () => settings;
export const useSettings = () => useSyncExternalStore(subscribe, () => settings);
export const useDark = () => useSyncExternalStore(subscribe, () => isDark);

dark.addEventListener("change", () => { apply(); listeners.forEach((listener) => listener()); });
apply();
