import type { CSSProperties } from "react";
import { useDocumentOutline } from "@docx-editor.dev/react";
import { t } from "../i18n";
import { changeSettings, isCompact } from "../settings";

export function OutlinePane() {
  const { items, selectedBlockId, goTo, isEmpty } = useDocumentOutline();
  return (
    <aside className="left-pane" aria-label={t("outline")}>
      <div className="pane-heading">{t("outline")}</div>
      {isEmpty ? <p className="pane-empty">{t("outlineEmpty")}</p> : (
        <nav className="outline-list">
          {items.map(({ heading, depth }) => (
            <button key={heading.blockId} type="button" className={`outline-link${heading.blockId === selectedBlockId ? " active" : ""}`} style={{ "--outline-depth": depth } as CSSProperties}
              onMouseDown={(event) => event.preventDefault()} onClick={() => { goTo(heading.blockId); if (isCompact()) changeSettings({ outline: false }); }}>{heading.text || "—"}</button>
          ))}
        </nav>
      )}
    </aside>
  );
}
