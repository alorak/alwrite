// The open documents and everything that happens to them as files: opening,
// saving, closing and keeping drafts of unsaved work.

import { blankDocumentBytes, type DocxEditorInstance } from "@docx-editor.dev/core/editor";
import { ask, toast } from "./dialogs";
import { docxToOdt, encryptOdt, encryptOffice, FormatError, openDocument, rebuildDocx, restoreDocx, trackChanges, unprotect, type Format, type Loss, type Opened, type Secret, type Undo } from "./formats";
import { t, type TextKey } from "./i18n";
import * as platform from "./platform";
import { getSettings } from "./settings";
import { createStore } from "./store";

export interface Doc {
  readonly key: string;
  name: string;
  /** The file it was opened from or last saved to; null while it only exists here. */
  file: number | null;
  /** What that file is. */
  format: Format;
  /** What the editor starts from; later changes live in the editor only. */
  bytes: Uint8Array;
  /** What the editor needed changed in the file; saving puts it back. */
  undo: Undo | null;
  /** What the file says about marking changes, and what counts now. */
  tracked: boolean;
  tracking: boolean;
  losses: Loss[];
  /** The password that opened it or was set since. Files and drafts are written with it. */
  secret: Secret | null;
  /** Set or removed here and not in the file yet. */
  newSecret: boolean;
  /** The file was damaged; it is never overwritten with what was left of it. */
  repaired: boolean;
  lossesSeen: boolean;
  protectionSeen: boolean;
  mode: "edit" | "view";
  dirty: boolean;
  /** Counts changes, so that typing during a save leaves the document unsaved. */
  changes: number;
  /** The user already chose to keep writing ODT. */
  keepOdt: boolean;
  busy: boolean;
}

const store = createStore<{ docs: Doc[]; active: string | null; loading: string | null }>({ docs: [], active: null, loading: null });
export const useDocuments = store.use;
export const activeDoc = () => store.get().docs.find((doc) => doc.key === store.get().active) ?? null;

const editors = new Map<string, DocxEditorInstance>();
export const setEditor = (key: string, editor: DocxEditorInstance) => editors.set(key, editor);
export const editorOf = (key: string) => editors.get(key);

export const update = (key: string, change: Partial<Doc>) =>
  store.set({ docs: store.get().docs.map((doc) => (doc.key === key ? { ...doc, ...change } : doc)) });
export const documentOf = (key: string) => store.get().docs.find((doc) => doc.key === key);
const get = documentOf;

const LOSS_TEXTS: Record<Loss, TextKey> = {
  comments: "lossComments", changes: "lossChanges", objects: "lossObjects", equations: "lossEquations",
  charts: "lossCharts", images: "lossImages", formatting: "lossFormatting",
};
export const describeLosses = (losses: Loss[]) => losses.map((loss) => t(LOSS_TEXTS[loss])).join(", ");

const ERRORS: Record<FormatError["code"], TextKey> = {
  password: "errorPassword", "wrong-password": "errorPassword", encryption: "errorEncryption", damaged: "errorDamaged", rtf: "errorRtf", unknown: "errorUnknown", "too-large": "errorTooLarge",
};
const reason = (error: unknown) => (error instanceof FormatError ? t(ERRORS[error.code]) : error instanceof Error ? error.message : String(error));

function add(doc: Pick<Doc, "name" | "file" | "format" | "bytes"> & Partial<Doc>) {
  const { docs } = store.get();
  const entry: Doc = {
    key: crypto.randomUUID(), undo: null, tracked: false, tracking: doc.tracked ?? false, losses: [], secret: null, newSecret: false, repaired: false, lossesSeen: false, protectionSeen: false, mode: getSettings().openMode, dirty: false, changes: 0, keepOdt: false, busy: false, ...doc,
  };
  // An untouched new document gives way to the first real one.
  const kept = docs.filter((other) => other.file !== null || other.dirty || other.changes > 0 || entry.file === null);
  store.set({ docs: [...kept, entry], active: entry.key });
}

export const activate = (key: string) => store.set({ active: key });

export function newDocument() {
  add({ name: `${t("untitled")}.docx`, file: null, format: "docx", bytes: blankDocumentBytes(), mode: "edit" });
}

/** Lets the "opening" message appear before a conversion keeps the page busy. */
const painted = () => new Promise<void>((resolve) => setTimeout(resolve, document.hidden ? 0 : 30));

/** Asks for the password until it fits; null when the user gives up. */
async function unlock(name: string, bytes: Uint8Array): Promise<Opened | null> {
  let password: string | undefined;
  for (;;) {
    try { return openDocument(bytes, password); } catch (error) {
      if (!(error instanceof FormatError) || (error.code !== "password" && error.code !== "wrong-password")) throw error;
      const answer = await ask({ title: t("passwordTitle"), text: t(error.code === "password" ? "passwordText" : "passwordWrong", name), field: "password", choices: [{ id: "open", label: t("openFile") }] });
      if (answer === null) return null;
      password = answer;
      await painted();
    }
  }
}

async function open(name: string, file: number | null, read: () => Promise<Uint8Array>, extra: Partial<Doc> = {}) {
  store.set({ loading: name });
  try {
    await painted();
    const opened = await unlock(name, await read());
    if (!opened) return false;
    const { docx, ...rest } = opened;
    add({ name, file, bytes: docx, ...rest, ...extra });
    return true;
  } catch (error) {
    console.error(error);
    toast(t("openFailed", name, reason(error)));
    return false;
  } finally {
    store.set({ loading: null });
  }
}

/** Opens what the user chose, one after the other; files that are already open come to the front. */
let queue = Promise.resolve();
export const openWaitingFiles = () => (queue = queue.then(async () => {
  for (const { id, name } of await platform.takeOpenedFiles()) {
    const known = store.get().docs.find((doc) => doc.file === id);
    if (known) activate(known.key);
    else await open(name, id, () => platform.readFile(id));
  }
}).catch((error: unknown) => toast(reason(error))));

export async function openDropped(files: Iterable<File>) {
  for (const file of files) await open(file.name, null, async () => new Uint8Array(await file.arrayBuffer()));
}

// ---- Saving ------------------------------------------------------------------

/** Templates and documents with macros stay what they are: Word does not open them under another ending. */
const withExtension = (name: string, format: Format) => {
  const [ending, kind] = /\.(docx?|odt|docm|dot[xm])$/i.exec(name) ?? [""];
  return `${ending ? name.slice(0, -ending.length) : name}.${format === "docx" && /^(docm|dot[xm])$/i.test(kind ?? "") ? kind!.toLowerCase() : format}`;
};

/** The document as DOCX, the way the editor sees it right now. */
export async function editorDocx(key: string): Promise<Uint8Array> {
  const editor = editors.get(key);
  return editor ? new Uint8Array(await editor.save()) : get(key)!.bytes;
}

/** The document as DOCX for everyone else. */
export async function currentDocx(key: string): Promise<Uint8Array> {
  const docx = await editorDocx(key);
  const { undo, tracked, tracking } = get(key)!;
  const restored = undo ? restoreDocx(docx, undo) : docx;
  return tracking === tracked ? restored : trackChanges(restored, tracking);
}

/** With its password again, if it had one. */
const sealDocx = (key: string, docx: Uint8Array) => { const secret = get(key)?.secret; return secret ? encryptOffice(docx, secret) : docx; };

/** The editor refused the file: reads it the way other formats are read and starts from that. */
export async function rebuild(key: string) {
  const doc = get(key);
  if (!doc || doc.repaired && doc.losses.length) return;
  try {
    await painted();
    const { docx, losses } = rebuildDocx(doc.bytes);
    update(key, { bytes: docx, undo: null, tracked: false, losses, repaired: true });
  } catch (error) {
    console.error(error);
  }
}

/** Opens the document again without its protection. Only for protection that has no password. */
export async function stopProtection(key: string) {
  try {
    const { docx, undo, tracked } = openDocument(unprotect(await currentDocx(key)));
    update(key, { bytes: docx, undo, tracked, tracking: tracked });
    changed(key);
  } catch (error) {
    console.error(error);
    toast(t("stopProtectionFailed", reason(error)));
  }
}

/** The file gets the password, or loses it, when it is saved the next time. */
export function setPassword(key: string, password: string | null) {
  update(key, { secret: password === null ? null : { password }, newSecret: true });
  changed(key);
  toast(t(password === null ? "passwordRemoved" : "passwordAdded"));
}

/** False when the user backed out or it failed. */
export async function save(key: string, saveAs = false): Promise<boolean> {
  const doc = get(key);
  if (!doc || doc.busy) return false;
  update(key, { busy: true });
  try {
    let format: Format = "docx";
    if (doc.format === "odt" && doc.file !== null) {
      if (doc.keepOdt && !saveAs) format = "odt";
      else {
        const answer = await ask({
          title: t("odtSaveTitle"), text: t("odtSaveText"),
          choices: [{ id: "docx", label: t("saveAsDocx"), kind: "primary", note: t("recommended") }, { id: "odt", label: t("saveAsOdt") }],
        });
        if (answer === null) return false;
        format = answer as Format;
      }
    }
    const { changes } = get(key)!;
    const docx = await currentDocx(key);
    const converted = format === "odt" ? docxToOdt(docx) : null;
    const { secret } = get(key)!;
    const bytes = !converted ? sealDocx(key, docx) : secret ? encryptOdt(converted.bytes, secret) : converted.bytes;
    let { file, name } = doc;
    // A different format needs a new file: the one that was opened is never overwritten with it.
    if (saveAs || file === null || format !== doc.format || doc.repaired) {
      const target = await platform.saveFileAs(withExtension(name, format), bytes);
      if (!target) return false;
      ({ id: file, name } = target);
    } else {
      try {
        // Android cannot swap a finished file into place, so a copy has to survive a failed save.
        if (platform.isAndroid && format === "docx") await platform.saveDraft(key, name, bytes).catch(console.error);
        await platform.saveFile(file, bytes);
      } catch (error) {
        const readOnly = error instanceof platform.ReadOnlyError;
        if (!readOnly && !(error instanceof platform.ChangedError)) throw error;
        const answer = await ask(readOnly ? {
          title: t("readOnlyTitle"), text: t("readOnlyText", name), choices: [{ id: "saveAs", label: t("saveAs"), kind: "primary" }],
        } : {
          title: t("changedTitle"), text: t("changedText", name),
          choices: [{ id: "overwrite", label: t("overwrite"), kind: "danger" }, { id: "saveAs", label: t("saveAs") }],
        });
        if (answer === null) return false;
        if (answer === "overwrite") await platform.saveFile(file, bytes, true);
        else {
          const target = await platform.saveFileAs(withExtension(name, format), bytes);
          if (!target) return false;
          ({ id: file, name } = target);
        }
      }
    }
    const dirty = get(key)!.changes !== changes;
    update(key, { file, name, format, dirty, newSecret: false, repaired: false, keepOdt: format === "odt" });
    if (!dirty) await platform.removeDraft(key).catch(console.error);
    toast(converted?.losses.length ? t("odtLosses", describeLosses(converted.losses)) : t("saved", name));
    return true;
  } catch (error) {
    console.error(error);
    toast(t("saveFailed", reason(error)));
    return false;
  } finally {
    update(key, { busy: false });
  }
}

/** Saves or drops the changes, as the user wants; false when they want to go on. */
async function settle(key: string): Promise<boolean> {
  const doc = get(key);
  if (!doc?.dirty) return true;
  activate(key);
  const answer = await ask({
    title: t("closeTitle"), text: t("closeText", doc.name),
    choices: [{ id: "save", label: t("save"), kind: "primary" }, { id: "drop", label: t("dontSave"), kind: "danger" }],
  });
  if (answer === "drop") return true;
  return answer === "save" && (await save(key)) && settle(key);
}

export async function closeDocument(key: string): Promise<boolean> {
  if (!(await settle(key))) return false;
  await platform.removeDraft(key).catch(console.error);
  const { docs, active } = store.get();
  const index = docs.findIndex((doc) => doc.key === key);
  const left = docs.filter((doc) => doc.key !== key);
  editors.delete(key);
  closed.forEach((listener) => listener(key));
  store.set({ docs: left, active: active === key ? (left[Math.min(index, left.length - 1)]?.key ?? null) : active });
  return true;
}

/** Others keep things for a document too. */
const closed = new Set<(key: string) => void>();
export const onDocumentClosed = (listener: (key: string) => void) => closed.add(listener);

let closing = false;
/** The window is about to close: every unsaved document gets its question first. */
export async function closeApp() {
  await platform.closeAcknowledged();
  if (closing) return;
  closing = true;
  try {
    const { docs } = store.get();
    for (const doc of docs) if (!(await settle(doc.key))) return;
    for (const doc of docs) await platform.removeDraft(doc.key).catch(console.error);
    await platform.quit();
  } finally {
    closing = false;
  }
}

// ---- Drafts ------------------------------------------------------------------

const DRAFT_DELAY = 20_000;
const draftTimers = new Map<string, ReturnType<typeof setTimeout>>();

async function keepDraft(key: string) {
  clearTimeout(draftTimers.get(key));
  draftTimers.delete(key);
  try {
    const bytes = get(key)?.dirty ? sealDocx(key, await currentDocx(key)) : null;
    // It may have been saved or closed while the draft was being made.
    if (bytes && get(key)?.dirty) await platform.saveDraft(key, get(key)!.name, bytes);
  } catch (error) {
    console.error("Keeping a draft failed:", error);
  }
}

/** Android may end an app at any time once it is off the screen, without a word. */
if (platform.isAndroid && platform.native) {
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;
    for (const key of [...draftTimers.keys()]) void keepDraft(key);
    const { docs, active } = store.get();
    void platform.keepSession(docs.map(({ file, name, format, key, dirty }) => ({ file, name, format, key, dirty, active: key === active }))).catch(console.error);
  });
}

export function changed(key: string) {
  const doc = get(key);
  if (!doc) return;
  update(key, { dirty: true, changes: doc.changes + 1 });
  if (!platform.native || draftTimers.has(key)) return;
  draftTimers.set(key, setTimeout(() => void keepDraft(key), DRAFT_DELAY));
}

/** Opens everything as it was when Android ended the app; unsaved work stays unsaved. */
async function restoreSession() {
  const documents = await platform.lastSession();
  for (const { key, name, file, format, dirty } of documents) {
    if (dirty) await open(name, file, () => platform.readDraft(key), { key, format: format as Format, dirty, changes: 1 });
    else if (file !== null) await open(name, file, () => platform.readFile(file), { key });
  }
  const active = documents.find((doc) => doc.active && get(doc.key));
  if (active) activate(active.key);
}

/** At the start: what was open, what other programs want to open, and after a crash what was not saved. */
export async function start() {
  await restoreSession().catch(console.error);
  void openWaitingFiles();
  await offerDrafts();
}

async function offerDrafts() {
  const drafts = (await platform.drafts()).filter((draft) => !get(draft.key));
  if (!drafts.length) return;
  const answer = await ask({
    title: t("recoverTitle"), text: t("recoverText"), items: drafts.map((draft) => `${draft.name} · ${new Date(draft.time).toLocaleString(document.documentElement.lang)}`),
    choices: [{ id: "open", label: t("recoverOpen"), kind: "primary" }, { id: "drop", label: t("recoverDiscard"), kind: "danger" }],
  });
  if (answer === null) return; // Asked again next time.
  for (const draft of drafts) {
    if (answer === "open") {
      const bytes = await platform.readDraft(draft.key);
      const opened = await open(withExtension(t("recoveredName", draft.name.replace(/\.\w+$/, "")) + (/\.\w+$/.exec(draft.name)?.[0] ?? ""), "docx"), null, async () => bytes, { dirty: true, changes: 1 });
      if (!opened) continue; // Without its password it stays a draft.
      const doc = activeDoc();
      if (doc) await platform.saveDraft(doc.key, doc.name, bytes);
    }
    await platform.removeDraft(draft.key);
  }
}
