import { useEffect, useRef, useState, type ReactNode } from "react";
import { useDocxEditor, useEditorState, useReviewAuthors } from "@docx-editor.dev/react";
import { Check, CheckCheck, ChevronDown, ChevronUp, MessageSquarePlus, Pencil, Reply, RotateCcw, Trash2, X } from "lucide-react";
import type { Doc } from "../documents";
import { t, useLanguage } from "../i18n";
import { changeSettings, isCompact, useSettings } from "../settings";
import type { Change, Comment, Remark } from "../review";
import { askAuthor, setTracking } from "../tracking";
import { Dropdown } from "./Dropdown";
import { selectHasSelection, selectOnlyTracked } from "./selectors";

const KINDS: Record<Change["revisionKind"], Parameters<typeof t>[0]> = {
  insert: "changeInsert", delete: "changeDelete", replace: "changeReplace", moveFrom: "changeMoved", moveTo: "changeMoved", format: "changeFormat", paragraphMark: "changeParagraph", structural: "changeTable",
};

function Head({ item, color, children }: { item: Comment | Change; color: string | undefined; children?: ReactNode }) {
  const language = useLanguage();
  const date = item.date ? new Date(item.date) : null;
  return (
    <div className="remark-head">
      <span className="remark-face" style={{ background: color }} aria-hidden>{item.initials.slice(0, 2)}</span>
      <strong>{item.author || t("unknownAuthor")}</strong>
      {/* The files carry local time marked as if it were universal time. */}
      {date && !Number.isNaN(date.getTime()) && <time dateTime={item.date}>{date.toLocaleString(language, { dateStyle: "medium", timeStyle: "short", ...(item.date!.endsWith("Z") && { timeZone: "UTC" }) })}</time>}
      {children}
    </div>
  );
}

const Body = ({ item }: { item: Comment | Change }) => item.kind === "comment" ? <p>{item.text}</p> : (
  <p><span className="remark-kind">{t(KINDS[item.revisionKind])}{item.text.trim() && ":"}</span>{" "}
    {item.replacedText && <><del>{item.replacedText}</del>{" "}</>}
    {item.revisionKind === "delete" || item.revisionKind === "moveFrom" ? <del>{item.text}</del> : item.revisionKind === "format" ? item.text : <ins>{item.text}</ins>}
  </p>
);

/** Where a comment or an answer is written. `send` says whether it was taken. */
function Composer({ placeholder, start = "", send, onClose }: { placeholder: string; start?: string; send: (text: string) => Promise<boolean>; onClose: () => void }) {
  const [text, setText] = useState(start);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { field.current!.focus(); field.current!.setSelectionRange(start.length, start.length); }, [start]);
  const submit = async () => { if (text.trim() && await send(text.trim())) onClose(); };
  return (
    <form className="remark-composer" onSubmit={(event) => { event.preventDefault(); void submit(); }} onClick={(event) => event.stopPropagation()}>
      <textarea ref={field} value={text} rows={3} placeholder={placeholder} aria-label={placeholder} onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") { event.stopPropagation(); onClose(); }
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void submit(); }
        }} />
      <div><button type="button" className="text-button" onClick={onClose}>{t("cancel")}</button><button type="submit" className="primary-button small" disabled={!text.trim()}>{t("aiSend")}</button></div>
    </form>
  );
}

const Action = ({ label, icon, run, text }: { label: string; icon: ReactNode; run: () => void; text?: boolean }) => (
  <button type="button" className={text ? "remark-action named" : "remark-action"} title={text ? undefined : label} aria-label={label} onClick={(event) => { event.stopPropagation(); run(); }}>{icon}{text && label}</button>
);

export function ReviewPane({ doc, remarks, composing, setComposing, onClose }: { doc: Doc; remarks: Remark[]; composing: boolean; setComposing: (open: boolean) => void; onClose: () => void }) {
  const editor = useDocxEditor();
  const { changes, author } = useSettings();
  const authors = useReviewAuthors();
  const colors = new Map(authors.map(({ author: name, color }) => [name, color]));
  const selected = useEditorState(selectHasSelection);
  const onlyTracked = useEditorState(selectOnlyTracked);
  const list = useRef<HTMLDivElement>(null);
  /** The card that is being answered or written anew. */
  const [writing, setWriting] = useState<{ key: string; edit: boolean } | null>(null);
  const editable = doc.mode === "edit";
  const hasChanges = remarks.some(({ item }) => item.kind === "revision");
  const shown = remarks.filter(({ item }) => item.kind === "comment" || changes);
  const active = shown.find(({ item, replies }) => item.isActive || replies.some((reply) => reply.isActive))?.item.key;
  // A click on a marked word brings its comment into sight.
  useEffect(() => { if (active) list.current?.querySelector(".remark.active")?.scrollIntoView({ block: "nearest" }); }, [active]);

  const go = (item: Comment | Change) => {
    if (!item.activatable) return;
    editor?.setActiveReviewItem(item.key, { reveal: "centerIfNeeded" });
    if (isCompact()) onClose();
  };
  const all = (action: "accept" | "reject") => editor?.exec({ type: "resolveAllReviewChanges", action, scope: "document" });
  const step = (direction: "previous" | "next") => editor?.exec({ type: "navigateReviewChange", direction });
  const comment = async (text: string) => { const name = await askAuthor(); return Boolean(name && editor?.addComment(text, name).ok); };
  const answer = (item: Comment | Change) => async (text: string) => { const name = await askAuthor(); return Boolean(name && editor?.replyToReviewItem(item.key, text, name).ok); };
  const own = (item: Comment) => author !== "" && item.author === author;
  const manage = (item: Comment) => <>
    {own(item) && <Action label={t("editComment")} icon={<Pencil />} run={() => setWriting({ key: item.key, edit: true })} />}
    <Action label={t("deleteComment")} icon={<Trash2 />} run={() => { editor?.deleteReviewItem(item.key); }} />
  </>;
  const body = (item: Comment | Change) => writing?.edit && writing.key === item.key
    ? <Composer placeholder={t("commentPlaceholder")} start={item.text} send={async (text) => Boolean(editor?.setCommentText(item.key, text).ok)} onClose={() => setWriting(null)} />
    : <Body item={item} />;

  return (
    <aside className="review-pane" aria-label={t("review")}>
      <div className="review-head"><strong>{t("review")}</strong>
        {hasChanges && changes && <>
          <button type="button" className="icon-button" title={t("previousChange")} aria-label={t("previousChange")} onMouseDown={(event) => event.preventDefault()} onClick={() => step("previous")}><ChevronUp /></button>
          <button type="button" className="icon-button" title={t("nextChange")} aria-label={t("nextChange")} onMouseDown={(event) => event.preventDefault()} onClick={() => step("next")}><ChevronDown /></button>
        </>}
        {hasChanges && editable && <Dropdown label={t("allChanges")} className="icon-button" button={<CheckCheck />} items={[
          { id: "accept", label: t("acceptAll"), icon: <Check />, run: () => all("accept") },
          { id: "reject", label: t("rejectAll"), icon: <X />, run: () => all("reject") },
        ]} />}
        <button type="button" className="icon-button" aria-label={t("close")} onClick={onClose}><X /></button>
      </div>
      {editable && <label className="review-option"><input type="checkbox" checked={doc.tracking || onlyTracked} disabled={onlyTracked} onChange={(event) => void setTracking(doc.key, event.target.checked)} />{t("trackChanges")}</label>}
      {hasChanges && <label className="review-option"><input type="checkbox" checked={changes} onChange={(event) => changeSettings({ changes: event.target.checked })} />{t("showChanges")}</label>}
      {editable && (composing
        ? <div className="review-new"><Composer placeholder={t("commentPlaceholder")} send={comment} onClose={() => setComposing(false)} /></div>
        : <div className="review-new"><button type="button" className="secondary-button small" disabled={!selected} onMouseDown={(event) => event.preventDefault()} onClick={() => setComposing(true)}><MessageSquarePlus />{t("addComment")}</button>{!selected && <small>{t("commentHint")}</small>}</div>)}
      <div ref={list} className="review-list">
        {shown.length === 0 && <p className="pane-empty">{t("reviewEmpty")}</p>}
        {shown.map(({ item, replies }) => (
          <div key={item.key} role="button" tabIndex={0} className={`remark${item.key === active ? " active" : ""}${item.kind === "comment" && item.resolved ? " resolved" : ""}`} aria-disabled={!item.activatable || undefined}
            onMouseDown={(event) => { if (!(event.target as Element).closest("textarea")) event.preventDefault(); }} onClick={() => go(item)}
            onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); go(item); } }}>
            <Head item={item} color={colors.get(item.author)} />
            {body(item)}
            {replies.map((reply) => <div key={reply.key} className="remark-reply"><Head item={reply} color={colors.get(reply.author)}>{editable && own(reply) && <span className="remark-tools">{manage(reply)}</span>}</Head>{body(reply)}</div>)}
            {item.kind === "comment" && item.resolved && <small><Check />{t("resolved")}</small>}
            {writing && !writing.edit && writing.key === item.key && <Composer placeholder={t("replyPlaceholder")} send={answer(item)} onClose={() => setWriting(null)} />}
            {editable && writing?.key !== item.key && (
              <div className="remark-actions">
                {item.kind === "revision" && !item.readOnly && <>
                  <Action text label={t("aiApply")} icon={<Check />} run={() => { editor?.acceptReviewItem(item.key); }} />
                  <Action text label={t("aiReject")} icon={<X />} run={() => { editor?.rejectReviewItem(item.key); }} />
                </>}
                {item.kind === "comment" && <Action text label={t(item.resolved ? "reopenComment" : "resolveComment")} icon={item.resolved ? <RotateCcw /> : <Check />} run={() => { editor?.setCommentResolved(item.key, !item.resolved); }} />}
                {!(item.kind === "comment" && item.resolved) && <Action label={t("reply")} icon={<Reply />} run={() => setWriting({ key: item.key, edit: false })} />}
                {item.kind === "comment" && manage(item)}
              </div>
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}
