// Everything the page asks from the computer. In the desktop app the Rust side
// answers; it only hands out ids for files the user chose, never paths. In a
// plain browser, used while developing, the web's own means stand in.

import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

export interface FileRef { id: number; name: string; folder: string }
export interface Recent { key: string; name: string; folder: string }
export interface Draft { key: string; name: string; time: number }
export type Provider = "off" | "claude" | "openai" | "gemini";
export interface AiSettings { provider: Provider; model: string; baseUrl: string; hasKey: boolean }
export interface HostAction { action: string; data: unknown }

export const desktop = isTauri();
export const isMac = /Mac/.test(navigator.userAgent);

/** Thrown when the file on disk is newer than the one that was opened. */
export class ChangedError extends Error {}

const encode = encodeURIComponent;

/** The browser's stand-in for files on disk. */
const memory = new Map<number, Uint8Array>();
let nextId = 1;
const waiting: FileRef[] = [];
const actionListeners = new Set<(action: HostAction) => void>();
export const emitAction = (action: string, data: unknown = null) => actionListeners.forEach((listener) => listener({ action, data }));

export function onHostAction(listener: (action: HostAction) => void): () => void {
  actionListeners.add(listener);
  const unlisten = desktop ? listen<HostAction>("host-action", ({ payload }) => listener(payload)) : null;
  return () => { actionListeners.delete(listener); void unlisten?.then((stop) => stop()); };
}

/** Bytes the page got by itself, by dropping a file on it. They have no place on disk yet. */
export async function pickFiles(): Promise<void> {
  if (desktop) return invoke("pick_files");
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.accept = ".docx,.doc,.odt";
  input.onchange = async () => {
    for (const file of input.files ?? []) {
      const id = nextId++;
      memory.set(id, new Uint8Array(await file.arrayBuffer()));
      waiting.push({ id, name: file.name, folder: "" });
    }
    emitAction("open-files");
  };
  input.click();
}

export const takeOpenedFiles = async (): Promise<FileRef[]> => desktop ? invoke("take_opened_files") : waiting.splice(0);

export async function readFile(id: number): Promise<Uint8Array> {
  if (desktop) return new Uint8Array(await invoke<ArrayBuffer>("read_file", { id }));
  return memory.get(id)!;
}

export async function saveFile(id: number, bytes: Uint8Array, force = false): Promise<void> {
  if (!desktop) { memory.set(id, bytes); return; }
  const result = await invoke<string>("save_file", bytes, { headers: { "file-id": String(id), force: force ? "1" : "0" } });
  if (result === "changed") throw new ChangedError();
}

/** Asks where to save; null when the user cancels. */
export async function saveFileAs(name: string, bytes: Uint8Array): Promise<FileRef | null> {
  if (desktop) return invoke("save_file_as", bytes, { headers: { "file-name": encode(name) } });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([bytes as BlobPart]));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  const id = nextId++;
  memory.set(id, bytes);
  return { id, name, folder: "" };
}

export const recents = async (): Promise<Recent[]> => desktop ? invoke("recents") : [];
/** False when the file is gone. */
export const openRecent = async (key: string): Promise<boolean> => desktop ? invoke("open_recent", { key }) : false;
export const clearRecents = async (): Promise<void> => { if (desktop) await invoke("clear_recents"); };

export const saveDraft = async (key: string, name: string, bytes: Uint8Array): Promise<void> => {
  if (desktop) await invoke("save_draft", bytes, { headers: { "draft-key": key, "file-name": encode(name) } });
};
export const removeDraft = async (key: string): Promise<void> => { if (desktop) await invoke("remove_draft", { key }); };
export const drafts = async (): Promise<Draft[]> => desktop ? invoke("drafts") : [];
export const readDraft = async (key: string): Promise<Uint8Array> => new Uint8Array(await invoke<ArrayBuffer>("read_draft", { key }));

/** Prints what @media print shows, on paper of this size in points. Waits until the page may change again. */
export async function printPage(width: number, height: number): Promise<void> {
  if (desktop && isMac) return invoke("print_page", { width, height });
  // Not every web view tells when its panel is closed; the next touch of the page does as well.
  const signs = ["afterprint", "pointerdown", "keydown"];
  const closed = new Promise<void>((resolve) => {
    const done = () => { signs.forEach((sign) => removeEventListener(sign, done, true)); resolve(); };
    signs.forEach((sign) => addEventListener(sign, done, true));
  });
  window.print();
  await closed;
}
/** Asks where the PDF goes, beside the document `file` at first; null when the user cancels. */
export const choosePdf = async (name: string, file: number | null): Promise<string | null> => desktop ? invoke("choose_pdf", { name, id: file }) : name;
/** Writes what @media print shows to the file chosen before. A browser can only offer its print panel. */
export async function writePdf(name: string, width: number, height: number): Promise<void> {
  if (!desktop) return printPage(width, height);
  // The PDF is titled after the page.
  const before = document.title;
  const title = name.replace(/\.pdf$/i, "");
  document.title = title;
  try { await invoke("write_pdf", { width, height }); }
  finally { if (document.title === title) document.title = before; }
}
export async function setTitle(title: string): Promise<void> {
  document.title = title;
  if (desktop) await getCurrentWindow().setTitle(title);
}
export const setNativeTheme = async (choice: string): Promise<void> => { if (desktop) await invoke("set_theme", { choice }); };
export const setNativeLanguage = async (language: string): Promise<void> => { if (desktop) await invoke("set_language", { language }); };
export const openUrl = async (url: string): Promise<void> => {
  if (desktop) await invoke("open_url", { url });
  else if (/^(https?|mailto):/i.test(url)) window.open(url, "_blank", "noopener");
};
/** The page is alive and will decide about closing. */
export const closeAcknowledged = async (): Promise<void> => { if (desktop) await invoke("close_acknowledged"); };
export const quit = async (): Promise<void> => { if (desktop) await invoke("quit_now"); };
export const appVersion = async (): Promise<string> => desktop ? invoke("app_version") : "dev";

// ---- Assistant ---------------------------------------------------------------

export const DEFAULT_URLS: Record<Exclude<Provider, "off">, string> = {
  claude: "https://api.anthropic.com", openai: "http://localhost:11434/v1", gemini: "https://generativelanguage.googleapis.com/v1beta",
};

export async function aiSettings(): Promise<AiSettings> {
  if (desktop) return invoke("ai_settings");
  return { provider: "off", model: "", baseUrl: "", hasKey: false, ...JSON.parse(localStorage.getItem("ai") ?? "{}") as Partial<AiSettings> };
}

/** `key`: undefined keeps the stored one, "" removes it. It cannot be read back. */
export async function saveAiSettings(settings: Omit<AiSettings, "hasKey">, key?: string): Promise<AiSettings> {
  if (desktop) return invoke("save_ai_settings", { settings, key });
  localStorage.setItem("ai", JSON.stringify(settings));
  return { ...settings, hasKey: false };
}

/**
 * `fetch` through the Rust side, which adds the key and only talks to the
 * configured server. `url` is a path below that server's address.
 */
export async function aiFetch(path: string, init: { method?: string; body?: string; headers?: Record<string, string>; signal?: AbortSignal | null }): Promise<Response> {
  const { method = "POST", body = "", headers = {}, signal } = init;
  if (!desktop) {
    const { provider, baseUrl } = await aiSettings();
    const base = baseUrl || (provider === "off" ? "" : DEFAULT_URLS[provider]);
    return fetch(base + path, { method, body: body || undefined, headers: { "content-type": "application/json", ...headers }, signal });
  }
  signal?.throwIfAborted();
  const id = nextId++;
  let head: ((response: Response) => void) | undefined;
  const response = new Promise<Response>((resolve) => { head = resolve; });
  let output!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { output = controller; },
    cancel() { void invoke("ai_cancel", { id }); },
  });
  let open = true;
  const channel = new Channel<ArrayBuffer | { status: number; headers: Record<string, string> } | { end: true }>((message) => {
    if (message instanceof ArrayBuffer) { if (open) output.enqueue(new Uint8Array(message)); }
    // The command itself may answer before the last piece has arrived here.
    else if ("end" in message) { if (open) { open = false; output.close(); } }
    else head?.(new Response([204, 304].includes(message.status) ? null : stream, message));
  });
  const abort = () => {
    if (!open) return;
    open = false;
    void invoke("ai_cancel", { id });
    output.error(new DOMException("Aborted", "AbortError"));
  };
  signal?.addEventListener("abort", abort, { once: true });
  const done = invoke("ai_request", { id, method, path, body, headers, channel }).catch((error: unknown) => {
      const failure = signal?.aborted ? new DOMException("Aborted", "AbortError") : new TypeError(String(error));
      if (open) { open = false; output.error(failure); }
      throw failure;
    }).finally(() => signal?.removeEventListener("abort", abort));
  // Until the head arrives, a failed request fails the fetch; afterwards the stream reports it.
  return Promise.race([response, done.then(() => response)]);
}
