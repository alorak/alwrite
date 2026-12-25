// One conversation per open document: what was said, what was suggested and
// what the user decided. The model hears about decisions with the next message.

import { createBrowserAutomationHost, type DocxEditorInstance } from "@docx-editor.dev/core/editor";
import { editorOf, onDocumentClosed, update } from "../documents";
import { toast } from "../dialogs";
import { t } from "../i18n";
import { aiSettings, type AiSettings } from "../platform";
import { createStore } from "../store";
import { describe, describeChanges, DocumentReader, EditError, Editing, preview, type Snapshot } from "./document";
import { checkSuggestion, extractSuggestion, withoutThoughts, type Edit } from "./edits";
import { startChat, type Chat, type UserTurn } from "./providers";

export interface Change { edit: Edit; before: string; after: string; chosen: boolean; state: "open" | "applied" | "failed"; reason?: string }
export interface Card { id: string; summary: string; changes: Change[]; status: "open" | "accepted" | "rejected"; snapshot: Snapshot }
export type Entry = { role: "user"; text: string } | { role: "assistant"; text: string; cards: Card[]; error?: string };
interface State { entries: Entry[]; busy: boolean }

type Host = ReturnType<typeof createBrowserAutomationHost>;
type Settings = Pick<AiSettings, "provider" | "model" | "baseUrl" | "hasKey">;

export class Conversation {
  readonly store = createStore<State>({ entries: [], busy: false });
  private chat: Chat | null = null;
  private chatSettings = "";
  /** What the model knows of the document. */
  private known: Snapshot | null = null;
  private reader: DocumentReader | null = null;
  private host: Host | null = null;
  private editor: DocxEditorInstance | null = null;
  /** Calls the model still waits to hear about. */
  private pending: { call: string; card?: string; failed?: string }[] = [];
  private stopper: AbortController | null = null;

  constructor(private readonly key: string) {}

  private last(change: Partial<Extract<Entry, { role: "assistant" }>>) {
    const entries = [...this.store.get().entries];
    entries[entries.length - 1] = { ...(entries.at(-1) as Extract<Entry, { role: "assistant" }>), ...change };
    this.store.set({ entries });
  }

  private setCard(id: string, change: Partial<Card>) {
    this.store.set({
      entries: this.store.get().entries.map((entry) => (entry.role === "assistant" ? { ...entry, cards: entry.cards.map((card) => (card.id === id ? { ...card, ...change } : card)) } : entry)),
    });
  }
  private card = (id: string) => this.store.get().entries.flatMap((entry) => (entry.role === "assistant" ? entry.cards : [])).find((card) => card.id === id);

  private connect() {
    const editor = editorOf(this.key);
    if (!editor) throw new Error(t("errorEditor"));
    if (editor !== this.editor || !this.host) {
      this.host?.dispose();
      const host = createBrowserAutomationHost(editor);
      this.editor = editor;
      this.host = host;
      this.reader = new DocumentReader((request) => host.execute(request));
      this.known = null;
    }
    return { editor, host: this.host, reader: this.reader! };
  }

  /** A different service has not heard anything yet. */
  private begin(settings: Settings) {
    const id = JSON.stringify([settings.provider, settings.model, settings.baseUrl]);
    if (this.chat && id === this.chatSettings) return this.chat;
    this.chat = startChat(settings);
    this.chatSettings = id;
    this.known = null;
    this.pending = [];
    return this.chat;
  }

  reset() {
    this.stop();
    this.chat = null;
    this.known = null;
    this.pending = [];
    this.store.set({ entries: [], busy: false });
  }

  stop() { this.stopper?.abort(); this.stopper = null; }

  dispose() { this.stop(); this.host?.dispose(); this.host = null; }

  private outcome(id: string | undefined) {
    const card = id && this.card(id);
    if (!card) return "The user did not see this suggestion.";
    if (card.status === "rejected") return "The user rejected this suggestion.";
    if (card.status === "open") return "The user has not decided about this suggestion.";
    return card.changes.map((change, index) => `${index + 1}. ${change.state === "applied" ? "applied" : change.state === "failed" ? `failed: ${change.reason}` : "left out by the user"}`).join("\n");
  }

  async send(question: string) {
    if (this.store.get().busy || !question.trim()) return;
    this.store.set({ busy: true, entries: [...this.store.get().entries, { role: "user", text: question }, { role: "assistant", text: "", cards: [] }] });
    const stopper = new AbortController();
    this.stopper = stopper;
    try {
      const chat = this.begin(await aiSettings());
      if (!chat) throw new Error(t("aiSetup"));
      const { editor, reader } = this.connect();
      const snapshot = reader.read();
      const news = this.known ? describeChanges(this.known, snapshot) : describe(snapshot);
      const selection = editor.query({ type: "selectedText" });
      let turn: UserTurn = {
        results: this.pending.map(({ call, card, failed }) => ({ call, text: failed ?? this.outcome(card), failed: !!failed })),
        texts: [...(news ? [news] : []), ...(selection ? [`<selection>${selection}</selection>`] : []), question],
      };
      let text = "";
      // A suggestion that cannot be read gets one more try, with the reason.
      for (let attempt = 0; ; attempt++) {
        const start = text ? `${text}\n\n` : "";
        let raw = "";
        const answer = await chat.send(turn, (added) => { raw += added; this.last({ text: start + withoutThoughts(raw) }); }, stopper.signal);
        const written = answer.calls.length || answer.stop !== "done" ? null : extractSuggestion(withoutThoughts(answer.text));
        text = start + (written?.text ?? withoutThoughts(answer.text));
        if (answer.stop !== "done") {
          this.last({ text, error: t(answer.stop === "refused" ? "aiRefused" : answer.stop === "cut" ? "aiCut" : "aiInvalid") });
          return;
        }
        this.known = snapshot;
        this.pending = [];
        const cards: Card[] = [];
        const problems: string[] = [];
        for (const { id, input } of [...answer.calls, ...(written ? [{ id: "", input: written.input }] : [])]) {
          const made = this.makeCard(input, snapshot);
          if (typeof made === "string") problems.push(made);
          else cards.push(made);
          if (id) this.pending.push(typeof made === "string" ? { call: id, failed: made } : { call: id, card: made.id });
        }
        this.last({ text, cards: [...(this.store.get().entries.at(-1) as Extract<Entry, { role: "assistant" }>).cards, ...cards] });
        if (!problems.length || cards.length) return;
        if (attempt || !answer.calls.length) { this.last({ error: t("aiInvalid") }); return; }
        turn = { results: this.pending.map(({ call, failed }) => ({ call, text: failed!, failed: true })), texts: [] };
      }
    } catch (error) {
      if (stopper.signal.aborted) { if (!(this.store.get().entries.at(-1) as { text?: string } | undefined)?.text) this.last({ error: t("aiStopped") }); return; }
      console.error(error);
      this.last({ error: t("aiFailed", error instanceof Error ? error.message : String(error)) });
    } finally {
      if (this.stopper === stopper || !this.stopper) { this.stopper = null; this.store.set({ busy: false }); }
    }
  }

  /** What the user gets to see, or what is wrong with it. */
  private makeCard(input: unknown, snapshot: Snapshot): Card | string {
    const suggestion = checkSuggestion(input);
    if (!suggestion) return JSON.stringify({ INVALID_JSON: typeof input === "string" ? input.slice(0, 4000) : JSON.stringify(input)?.slice(0, 4000) });
    const changes: Change[] = [];
    const problems: string[] = [];
    for (const edit of suggestion.edits) {
      try { changes.push({ edit, ...preview(snapshot, edit), chosen: true, state: "open" }); }
      catch (error) { problems.push(error instanceof Error ? error.message : String(error)); }
    }
    if (!changes.length) return problems.join("\n");
    return { id: crypto.randomUUID(), summary: suggestion.summary, changes, status: "open", snapshot };
  }

  choose(id: string, index: number) {
    const card = this.card(id);
    if (card?.status === "open") this.setCard(id, { changes: card.changes.map((change, at) => (at === index ? { ...change, chosen: !change.chosen } : change)) });
  }

  reject(id: string) { this.setCard(id, { status: "rejected" }); }

  async accept(id: string) {
    const card = this.card(id);
    if (card?.status !== "open") return;
    const { editor, host } = this.connect();
    if (!editor.snapshot().editable) {
      update(this.key, { mode: "edit" });
      toast(t("aiViewMode"));
      for (let wait = 0; wait < 40 && !editor.snapshot().editable; wait++) await new Promise((resolve) => setTimeout(resolve, 25));
    }
    // Everything together is one step for undo.
    const group = editor.beginHistoryGroup();
    const run = host.beginHistoryGroupRun(group);
    const editing = new Editing((request) => (run ? run.execute(request) : host.execute(request)), card.snapshot);
    const changes = card.changes.map((change): Change => {
      if (!change.chosen) return change;
      try { editing.apply(change.edit); return { ...change, state: "applied" }; }
      catch (error) {
        if (!(error instanceof EditError)) console.error(error);
        return { ...change, state: "failed", reason: error instanceof EditError && error.message === "changed" ? t("aiStale") : error instanceof Error ? error.message : String(error) };
      }
    });
    run?.finish();
    group.end();
    this.setCard(id, { status: "accepted", changes });
  }

  show(edit: Edit, snapshot: Snapshot) {
    const target = edit.block ?? (edit.table && snapshot.tables.get(edit.table)?.rows[Math.max(0, (edit.row ?? 1) - 1)]?.cells[0]?.[0]?.id);
    const handle = target && snapshot.blocks.get(target)?.handle;
    if (!handle || !this.host || !this.editor) return;
    const text = snapshot.blocks.get(target)!.text;
    const range = this.host.highlightRangeOf({ start: { paragraph: handle, offset: 0 }, end: { paragraph: handle, offset: Math.max(1, text.length) } } as Parameters<Host["highlightRangeOf"]>[0]);
    if (range) this.editor.selectMatch(range);
  }
}

const conversations = new Map<string, Conversation>();
export function conversationOf(key: string) {
  let conversation = conversations.get(key);
  if (!conversation) conversations.set(key, conversation = new Conversation(key));
  return conversation;
}
onDocumentClosed((key) => {
  conversations.get(key)?.dispose();
  conversations.delete(key);
});
