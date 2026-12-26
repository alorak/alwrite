import { useEffect, useRef, useState } from "react";
import { useDocumentSearch } from "@docx-editor.dev/react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { setUi } from "../actions";
import { toast } from "../dialogs";
import { t } from "../i18n";

export function SearchPanel({ editable }: { editable: boolean }) {
  const search = useDocumentSearch();
  const [replacement, setReplacement] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const { clear } = search;
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
    return clear;
  }, []);
  const close = () => setUi({ search: false });
  const count = `${search.matches.length}${search.truncated ? "+" : ""}`;
  const replaceAll = () => {
    const result = search.replaceAll(replacement) as { ok: boolean; replacements?: { replaced: number } };
    if (result.ok) toast(t("replaced", result.replacements?.replaced ?? count));
  };
  return (
    <section className="search-panel" aria-label={t("find")} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}>
      <div className="search-row">
        <input ref={input} type="search" value={search.query} placeholder={t("findPlaceholder")} aria-label={t("findPlaceholder")} spellCheck={false}
          onChange={(event) => search.setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (event.shiftKey) search.previous(); else search.next(); } }} />
        <button type="button" className="icon-button" title={t("previous")} aria-label={t("previous")} disabled={!search.matches.length} onClick={() => search.previous()}><ChevronUp /></button>
        <button type="button" className="icon-button" title={t("next")} aria-label={t("next")} disabled={!search.matches.length} onClick={() => search.next()}><ChevronDown /></button>
        <button type="button" className="icon-button" title={t("close")} aria-label={t("close")} onClick={close}><X /></button>
      </div>
      {editable && (
        <div className="search-row">
          <input value={replacement} placeholder={t("replacePlaceholder")} aria-label={t("replacePlaceholder")} spellCheck={false} onChange={(event) => setReplacement(event.target.value)} />
          <button type="button" className="secondary-button small" disabled={!search.matches.length} onClick={() => search.replace(replacement)}>{t("replace")}</button>
          <button type="button" className="secondary-button small" disabled={!search.matches.length} onClick={replaceAll}>{t("replaceAll")}</button>
        </div>
      )}
      <div className="search-options">
        <label><input type="checkbox" checked={search.matchCase} onChange={(event) => search.setMatchCase(event.target.checked)} />{t("matchCase")}</label>
        <label><input type="checkbox" checked={search.wholeWord} onChange={(event) => search.setWholeWord(event.target.checked)} />{t("wholeWord")}</label>
        <span role="status">{!search.query || search.isPending ? "" : !search.matches.length ? t("noMatches") : t("matches", search.activeIndex < 0 ? "–" : search.activeIndex + 1, count)}</span>
      </div>
    </section>
  );
}
