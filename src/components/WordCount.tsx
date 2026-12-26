import { useEffect, useState } from "react";
import type { DocxEditorInstance } from "@docx-editor.dev/core/editor";
import { useDocxEditor } from "@docx-editor.dev/react";
import { run, setUi } from "../actions";
import { editorOf, type Doc } from "../documents";
import { formatNumber, t } from "../i18n";
import { countDocument, countSelection, type Counts } from "../word-count";
import { Dialog } from "./Dialogs";

const count = (editor: DocxEditorInstance) => ({ all: countDocument(editor), part: countSelection(editor) });
/** Something selected stands before the whole, as in "12 / 340 words". */
const share = (part: number | undefined, all: number) => (part === undefined ? "" : `${formatNumber(part)} / `) + formatNumber(all);

/** Words and characters below the document, or of what is selected in it. */
export function StatusBar({ active }: { active: boolean }) {
  const editor = useDocxEditor();
  const [counts, setCounts] = useState<{ all: Counts; part: Counts | null } | null>(null);
  useEffect(() => {
    if (!editor || !active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Not in the middle of fast typing or of dragging over text.
    const later = () => { timer ??= setTimeout(() => { timer = undefined; setCounts(count(editor)); }, 300); };
    later();
    const stops = [editor.on("change", later), editor.on("selectionChange", later)];
    return () => { clearTimeout(timer); stops.forEach((stop) => stop()); };
  }, [editor, active]);
  return (
    <footer className="status-bar">
      {counts && <button type="button" title={t("wordCount")} onMouseDown={(event) => event.preventDefault()} onClick={() => run("word-count")}>
        <span>{t("countWords", share(counts.part?.words, counts.all.words))}</span>
        <span>{t("countCharacters", share(counts.part?.characters, counts.all.characters))}</span>
      </button>}
    </footer>
  );
}

export function WordCountDialog({ doc }: { doc: Doc }) {
  const editor = editorOf(doc.key);
  const [counts] = useState(() => editor && count(editor));
  if (!editor || !counts) return null;
  const { all, part } = counts;
  const rows: [string, number, number?][] = [
    [t("pageCount"), editor.snapshot().page.total], [t("words"), all.words, part?.words], [t("charactersNoSpaces"), all.letters, part?.letters],
    [t("characters"), all.characters, part?.characters], [t("paragraphs"), all.paragraphs, part?.paragraphs],
  ];
  return (
    <Dialog title={t("wordCount")} onClose={() => { setUi({ panel: null }); }}>
      <table className="counts">
        {part && <thead><tr><td /><th scope="col">{t("selection")}</th><th scope="col">{t("wholeDocument")}</th></tr></thead>}
        <tbody>{rows.map(([label, whole, selected]) => <tr key={label}><th scope="row">{label}</th>{part && <td>{selected === undefined ? "–" : formatNumber(selected)}</td>}<td>{formatNumber(whole)}</td></tr>)}</tbody>
      </table>
      <p className="fine-print">{t("wordCountHint")}</p>
    </Dialog>
  );
}
