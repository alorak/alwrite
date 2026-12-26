// What menus, shortcuts and buttons can do. The native menu and the page see
// the same key press on some systems, so a repeat within a moment is dropped.

import { closeApp, closeDocument, activeDoc, newDocument, openWaitingFiles, save } from "./documents";
import * as platform from "./platform";
import { changeSettings, getSettings, isCompact } from "./settings";
import { createStore } from "./store";

export type Panel = "settings" | "about" | "word-count" | "symbols" | "password" | null;
const store = createStore<{ panel: Panel; search: boolean; assistant: boolean; /** On phones, where the list covers the page. */ review: boolean }>({ panel: null, search: false, assistant: false, review: false });
export const useUi = store.use;
export const setUi = store.set;
export const getUi = store.get;

/** What only the document on screen can do: zooming, printing, exporting. It registers itself here. */
type ViewAction = "zoom-in" | "zoom-out" | "zoom-reset" | "fit-width" | "print" | "export-pdf" | "page-setup" | "toggle-mode" | "undo" | "redo" | "select-all" | "comment";
let view: ((action: ViewAction) => void) | null = null;
export function registerView(handler: (action: ViewAction) => void) {
  view = handler;
  return () => { if (view === handler) view = null; };
}

const VIEW_ACTIONS = new Set<string>(["zoom-in", "zoom-out", "zoom-reset", "fit-width", "print", "export-pdf", "page-setup", "toggle-mode", "undo", "redo", "select-all", "comment"]);
const TEXT_COMMANDS: Record<string, string> = { undo: "undo", redo: "redo", "select-all": "selectAll" };

export function run(action: string) {
  const doc = activeDoc();
  // The search and assistant fields have a history of their own.
  if (TEXT_COMMANDS[action] && document.activeElement?.matches("input, textarea")) { document.execCommand(TEXT_COMMANDS[action]!); return; }
  if (VIEW_ACTIONS.has(action)) { view?.(action as ViewAction); return; }
  switch (action) {
    case "open": void platform.pickFiles(); break;
    case "open-files": void openWaitingFiles(); break;
    case "new": newDocument(); break;
    case "save": if (doc) void save(doc.key); break;
    case "save-as": if (doc) void save(doc.key, true); break;
    case "close": if (doc) void closeDocument(doc.key); else if (platform.isAndroid) void platform.leave(); else void closeApp(); break;
    case "close-app": void closeApp(); break;
    case "search": if (doc) store.set({ search: true }); break;
    case "assistant": if (doc) store.set({ assistant: !store.get().assistant }); break;
    case "word-count": case "password": if (doc) store.set({ panel: action }); break;
    case "symbols": if (doc?.mode === "edit") store.set({ panel: action }); break;
    case "settings": case "about": store.set({ panel: action }); break;
  }
}

/** The back button of Android closes what lies on top; with nothing left it leaves the app. */
export function goBack() {
  const dialog = [...document.querySelectorAll("dialog[open]")].at(-1);
  if (dialog) { dialog.dispatchEvent(new Event("cancel", { cancelable: true })); return; }
  // The lists and dialogs of the editor all close with Escape.
  if ([...document.querySelectorAll("[role=menu], [role=listbox], [role=dialog]")].some((element) => element.checkVisibility({ visibilityProperty: true }))) {
    const target = document.activeElement ?? document.body;
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true }));
    return;
  }
  const { search, assistant, review } = store.get();
  if (search) store.set({ search: false });
  else if (assistant) store.set({ assistant: false });
  else if (isCompact() && review && document.querySelector(".review-pane")) store.set({ review: false });
  else if (isCompact() && getSettings().outline && activeDoc()) changeSettings({ outline: false });
  else void platform.leave();
}

let last = { action: "", time: 0, source: "" };
export function runOnce(action: string, source: "menu" | "key") {
  const now = performance.now();
  if (last.action === action && last.source !== source && now - last.time < 250) return;
  last = { action, time: now, source };
  run(action);
}

const KEYS: Record<string, string> = {
  o: "open", n: "new", s: "save", "shift+s": "save-as", p: "print", "shift+p": "export-pdf", f: "search", w: "close", ",": "settings",
  "=": "zoom-in", "+": "zoom-in", "shift++": "zoom-in", "-": "zoom-out", "0": "zoom-reset", "shift+e": "toggle-mode",
};

export function onKeyDown(event: KeyboardEvent) {
  const command = platform.isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  // As in Word. With Alt the key itself may be another character.
  const action = !command ? undefined : event.altKey ? (event.code === "KeyM" && !event.shiftKey ? "comment" : undefined) : KEYS[(event.shiftKey ? "shift+" : "") + event.key.toLowerCase()];
  if (!action) return;
  // A browser keeps its own shortcuts for tabs and windows.
  if (!platform.native && (action === "new" || action === "close")) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat || action.startsWith("zoom")) runOnce(action, "key");
}
