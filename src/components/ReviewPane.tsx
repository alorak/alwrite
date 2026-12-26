import { useEffect, useRef } from "react";
import { useDocxEditor, useReviewAuthors } from "@docx-editor.dev/react";
import { Check, X } from "lucide-react";
import { t, useLanguage } from "../i18n";
import { changeSettings, isCompact, useSettings } from "../settings";
import type { Change, Comment, Remark } from "../review";

const KINDS: Record<Change["revisionKind"], Parameters<typeof t>[0]> = {
  insert: "changeInsert", delete: "changeDelete", replace: "changeReplace", moveFrom: "changeMoved", moveTo: "changeMoved", format: "changeFormat", paragraphMark: "changeParagraph", structural: "changeTable",
};

function Head({ item, color }: { item: Comment | Change; color: string | undefined }) {
  const language = useLanguage();
  const date = item.date ? new Date(item.date) : null;
  return (
    <div className="remark-head">
      <span className="remark-face" style={{ background: color }} aria-hidden>{item.initials.slice(0, 2)}</span>
      <strong>{item.author || t("unknownAuthor")}</strong>
      {/* The files carry local time marked as if it were universal time. */}
      {date && !Number.isNaN(date.getTime()) && <time dateTime={item.date}>{date.toLocaleString(language, { dateStyle: "medium", timeStyle: "short", ...(item.date!.endsWith("Z") && { timeZone: "UTC" }) })}</time>}
    </div>
  );
}

const Body = ({ item }: { item: Comment | Change }) => item.kind === "comment" ? <p>{item.text}</p> : (
  <p><span className="remark-kind">{t(KINDS[item.revisionKind])}{item.text.trim() && ":"}</span>{" "}
    {item.replacedText && <><del>{item.replacedText}</del>{" "}</>}
    {item.revisionKind === "delete" || item.revisionKind === "moveFrom" ? <del>{item.text}</del> : item.revisionKind === "format" ? item.text : <ins>{item.text}</ins>}
  </p>
);

export function ReviewPane({ remarks, onClose }: { remarks: Remark[]; onClose: () => void }) {
  const editor = useDocxEditor();
  const { changes } = useSettings();
  const authors = useReviewAuthors();
  const colors = new Map(authors.map(({ author, color }) => [author, color]));
  const list = useRef<HTMLDivElement>(null);
  const hasChanges = remarks.some(({ item }) => item.kind === "revision");
  const shown = remarks.filter(({ item }) => item.kind === "comment" || changes);
  const active = shown.find(({ item, replies }) => item.isActive || replies.some((reply) => reply.isActive))?.item.key;
  // A click on a marked word brings its comment into sight.
  useEffect(() => { if (active) list.current?.querySelector(".remark.active")?.scrollIntoView({ block: "nearest" }); }, [active]);

  const go = (item: Comment | Change) => {
    editor?.setActiveReviewItem(item.key, { reveal: "centerIfNeeded" });
    if (isCompact()) onClose();
  };
  return (
    <aside className="review-pane" aria-label={t("review")}>
      <div className="review-head"><strong>{t("review")}</strong><button type="button" className="icon-button" aria-label={t("close")} onClick={onClose}><X /></button></div>
      {hasChanges && <label className="review-option"><input type="checkbox" checked={changes} onChange={(event) => changeSettings({ changes: event.target.checked })} />{t("showChanges")}</label>}
      <div ref={list} className="review-list">
        {shown.length === 0 && <p className="pane-empty">{t("reviewEmpty")}</p>}
        {shown.map(({ item, replies }) => (
          <button key={item.key} type="button" className={`remark${item.key === active ? " active" : ""}${item.kind === "comment" && item.resolved ? " resolved" : ""}`} disabled={!item.activatable}
            onMouseDown={(event) => event.preventDefault()} onClick={() => go(item)}>
            <Head item={item} color={colors.get(item.author)} />
            <Body item={item} />
            {replies.map((reply) => <div key={reply.key} className="remark-reply"><Head item={reply} color={colors.get(reply.author)} /><Body item={reply} /></div>)}
            {item.kind === "comment" && item.resolved && <small><Check />{t("resolved")}</small>}
          </button>
        ))}
      </div>
    </aside>
  );
}
