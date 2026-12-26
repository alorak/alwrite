import { useEffect, useRef, useState } from "react";
import { useEditorState } from "@docx-editor.dev/react";
import { ArrowUp, Check, CircleAlert, Flag, Quote, RotateCcw, Sparkles, Square, X } from "lucide-react";
import { getUi, setUi, useUi } from "../actions";
import { selectHasSelection } from "../components/selectors";
import { ask } from "../dialogs";
import type { Doc } from "../documents";
import { t, type TextKey } from "../i18n";
import { aiSettings, DEFAULT_URLS, isAndroid, openUrl, type AiSettings } from "../platform";
import { bugs } from "../../package.json";
import { conversationOf, type Card, type Change, type Conversation, type Entry } from "./conversation";
import { compare } from "./diff";
import type { Edit } from "./edits";

const LABELS: Record<Edit["action"], TextKey> = {
  replace: "aiOpReplace", insert: "aiOpInsert", delete: "aiOpDelete", style: "aiOpStyle", format: "aiOpFormat",
  insert_row: "aiOpInsertRow", delete_row: "aiOpDeleteRow", insert_table: "aiOpInsertTable", delete_table: "aiOpDeleteTable",
};

/** Google Play asks for a way to report what a model wrote. */
async function report() {
  const answer = await ask({ title: t("aiReport"), text: t("aiReportText"), choices: [{ id: "report", label: t("aiReportSend"), kind: "primary" }] });
  const { email, url } = bugs as { email?: string; url: string };
  if (answer) await openUrl(email ? `mailto:${email}?subject=${encodeURIComponent(`alwrite: ${t("aiReport")}`)}` : url);
}

/** Long unchanged stretches are only there for orientation. */
function shorten(text: string, first: boolean, last: boolean) {
  if (text.length < 90) return text;
  return `${first ? "" : text.slice(0, 35)}…${last ? "" : text.slice(-35)}`;
}

function Difference({ change }: { change: Change }) {
  const { edit, before, after } = change;
  const clean = (text: string) => text.replace(/[\uFFFC\f]/g, "");
  if (edit.action === "style") return <p className="change-text"><b>{edit.style}</b> · {clean(before)}</p>;
  if (edit.action === "format") return <p className="change-text" style={{ fontWeight: edit.bold ? 750 : undefined, fontStyle: edit.italic ? "italic" : undefined, textDecoration: edit.underline ? "underline" : undefined }}>{clean(before)}</p>;
  const pieces = compare(clean(before), clean(after));
  return (
    <p className="change-text">
      {pieces.map((piece, index) => piece.kind === "add" ? <ins key={index}>{piece.text}</ins> : piece.kind === "remove" ? <del key={index}>{piece.text}</del>
        : <span key={index}>{shorten(piece.text, index === 0, index === pieces.length - 1)}</span>)}
      {edit.action === "replace" && edit.style && <b> · {edit.style}</b>}
    </p>
  );
}

function SuggestionCard({ card, conversation }: { card: Card; conversation: Conversation }) {
  const open = card.status === "open";
  const chosen = card.changes.filter((change) => change.chosen).length;
  return (
    <section className={`suggestion ${card.status}`}>
      <header><strong>{card.summary || t("aiChange")}</strong><small>{card.changes.length === 1 ? t("aiChange") : t("aiChanges", card.changes.length)}</small></header>
      <ul>
        {card.changes.map((change, index) => (
          <li key={index} className={`${change.chosen ? "" : "left-out"} ${change.state}`}>
            <div className="change-head">
              {open && card.changes.length > 1 && <input type="checkbox" checked={change.chosen} aria-label={t(LABELS[change.edit.action])} onChange={() => conversation.choose(card.id, index)} />}
              <button type="button" title={t("aiShow")} onMouseDown={(event) => event.preventDefault()} onClick={() => conversation.show(change.edit, card.snapshot)}>{t(LABELS[change.edit.action])}</button>
              {change.state === "applied" && <Check />}
            </div>
            <Difference change={change} />
            {change.state === "failed" && <small className="change-error">{t("aiApplyFailed", change.reason ?? "")}</small>}
          </li>
        ))}
      </ul>
      <footer>
        {open ? <>
          <button type="button" className="secondary-button small" onClick={() => conversation.reject(card.id)}><X />{t("aiReject")}</button>
          <button type="button" className="primary-button small" disabled={!chosen} onClick={() => void conversation.accept(card.id)}><Check />{t("aiApply")}</button>
        </> : <span>{t(card.status === "accepted" ? "aiApplied" : "aiRejected")}</span>}
      </footer>
    </section>
  );
}

function Message({ entry, conversation, busy }: { entry: Entry; conversation: Conversation; busy: boolean }) {
  if (entry.role === "user") return <div className="message user">{entry.text}</div>;
  return (
    <div className="message assistant-message">
      {entry.text && <div className="message-text">{entry.text}</div>}
      {entry.cards.map((card) => <SuggestionCard key={card.id} card={card} conversation={conversation} />)}
      {busy && <div className="thinking"><span className="loading-spinner" aria-hidden />{t("aiThinking")}</div>}
      {isAndroid && !busy && (entry.text || entry.cards.length > 0) && <button type="button" className="text-button report-button" onClick={() => void report().catch(console.error)}><Flag />{t("aiReport")}</button>}
      {entry.error && <div className="message-error" role="alert"><CircleAlert />{entry.error}</div>}
    </div>
  );
}

const EXAMPLES: TextKey[] = ["aiExampleSummary", "aiExampleFix", "aiExampleFormal"];

export function AssistantPanel({ doc }: { doc: Doc }) {
  const conversation = conversationOf(doc.key);
  const { entries, busy } = conversation.store.use();
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [text, setText] = useState("");
  const hasSelection = useEditorState(selectHasSelection);
  const { panel } = useUi();
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const ready = settings && settings.provider !== "off" && settings.model;

  // Also after the settings dialog was closed.
  useEffect(() => { if (!panel) void aiSettings().then(setSettings, console.error); }, [panel]);
  // On Android that would bring up the keyboard over the panel.
  useEffect(() => { if (ready && !isAndroid) input.current?.focus(); }, [!!ready]);
  useEffect(() => { const box = list.current; if (box) box.scrollTop = box.scrollHeight; }, [entries]);

  const send = (question: string) => { if (busy || !question.trim()) return; setText(""); void conversation.send(question); };
  const provider = settings?.provider;
  const address = provider && provider !== "off" ? new URL(settings.baseUrl || DEFAULT_URLS[provider]).host : "";
  return (
    <aside className="assistant" aria-label={t("aiTitle")}>
      <header className="assistant-head">
        <strong><Sparkles />{t("aiTitle")}</strong>{ready && <small title={settings.model}>{settings.model}</small>}
        {entries.length > 0 && <button type="button" className="icon-button" title={t("aiClear")} aria-label={t("aiClear")} onClick={() => conversation.reset()}><RotateCcw /></button>}
        <button type="button" className="icon-button" title={t("close")} aria-label={t("close")} onClick={() => setUi({ assistant: !getUi().assistant })}><X /></button>
      </header>
      <div ref={list} className="assistant-list" aria-live="polite">
        {!entries.length && (
          <div className="assistant-intro">
            {ready ? <>
              <p>{t("aiIntro")}</p>
              {EXAMPLES.map((key) => <button key={key} type="button" onClick={() => send(t(key))}>{t(key)}</button>)}
              <small>{t("aiPrivacy", address)}</small>
            </> : settings && <>
              <p>{t("aiSetupText")}</p>
              <button type="button" className="primary-button" onClick={() => setUi({ panel: "settings" })}>{t("aiSetup")}</button>
            </>}
          </div>
        )}
        {entries.map((entry, index) => <Message key={index} entry={entry} conversation={conversation} busy={busy && index === entries.length - 1} />)}
      </div>
      {ready && (
        <form className="assistant-input" onSubmit={(event) => { event.preventDefault(); send(text); }}>
          {hasSelection && <span className="selection-note"><Quote />{t("aiSelection")}</span>}
          <textarea ref={input} rows={3} enterKeyHint="send" value={text} placeholder={t("aiPlaceholder")} aria-label={t("aiPlaceholder")} onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(text); } }} />
          {busy ? <button type="button" className="send-button" title={t("aiStop")} aria-label={t("aiStop")} onClick={() => conversation.stop()}><Square /></button>
            : <button type="submit" className="send-button" disabled={!text.trim()} title={t("aiSend")} aria-label={t("aiSend")}><ArrowUp /></button>}
        </form>
      )}
    </aside>
  );
}
