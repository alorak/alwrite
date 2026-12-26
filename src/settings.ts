import { useSyncExternalStore } from "react";
import { setLanguage, systemLanguage, type Language } from "./i18n";
import { isAndroid, setNativeLanguage, setNativeTheme } from "./platform";

export interface Settings {
  language: Language | "system";
  theme: "system" | "light" | "dark";
  openMode: "edit" | "view";
  outline: boolean;
  /** The list of comments and changes, for documents that have any. */
  review: boolean;
  /** Deleted and inserted text is marked, instead of showing the outcome alone. */
  changes: boolean;
  /** Stands next to comments and tracked changes; empty until it is needed. */
  author: string;
  /** Inserted lately, the last one first. */
  symbols: string[];
}

const KEY = "settings";
const DEFAULTS: Settings = { language: "system", theme: "system", openMode: "edit", outline: false, review: true, changes: true, author: "", symbols: [] };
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
  // Android colours the bars around the page, which needs to know what is shown.
  void setNativeTheme(isAndroid ? (isDark ? "dark" : "light") : settings.theme).catch(console.error);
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

/** A phone, where the panels lie over the document and the top bar has room for little. */
const compact = matchMedia("(max-width: 720px) and (pointer: coarse)");
export const isCompact = () => compact.matches;
export const useCompact = () => useSyncExternalStore((listener) => { compact.addEventListener("change", listener); return () => compact.removeEventListener("change", listener); }, isCompact);

dark.addEventListener("change", () => { apply(); listeners.forEach((listener) => listener()); });
apply();
