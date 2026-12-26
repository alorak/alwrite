import { useEffect, useRef } from "react";
import { selectCurrentPage } from "./selectors";
import { useEditorState, useZoom } from "@docx-editor.dev/react";
import { BookOpen, ChevronDown, Ellipsis, FileDown, FilePlus2, FileText, FolderOpen, Info, Minus, MessageSquareText, MoveHorizontal, PanelLeft, PencilLine, PenLine, Plus, Printer, Save, SaveAll, Search, Settings, Sparkles, FileSliders, LockKeyhole, WholeWord, X } from "lucide-react";
import { registerView, run, setUi, useUi } from "../actions";
import { editorOf, activate, closeDocument, update, useDocuments, type Doc } from "../documents";
import { percent, t } from "../i18n";
import { isAndroid, isMac, native } from "../platform";
import { setTracking } from "../tracking";
import { changeSettings, useCompact, useSettings } from "../settings";
import { Dropdown, type MenuItem } from "./Dropdown";

const key = (letter: string, shift = false) => (isMac ? `${shift ? "⇧" : ""}⌘${letter}` : `Ctrl+${shift ? "Shift+" : ""}${letter}`);

function Brand() {
  return <div className="brand"><span className="brand-title">al<span className="brand-dot">write</span></span></div>;
}

/** The list of comments and changes, and what starts one. */
export interface Review { count: number; open: boolean; toggle: () => void; comment: () => void }

/** Only while editing or viewing a document; the parts that need the editor. */
function DocumentControls({ doc, active, print, exportPdf, pageSetup, review }: { review: Review; doc: Doc; active: boolean; print: () => void; exportPdf: () => void; pageSetup: () => void }) {
  const page = useEditorState(selectCurrentPage);
  const { search, assistant } = useUi();
  const { outline } = useSettings();
  const zoom = useZoom();
  // Small screens have no room for the margins of the first.
  const fit = isAndroid ? zoom.auto : zoom.fitToWidth;
  const compact = useCompact();
  const setMode = (mode: Doc["mode"]) => update(doc.key, { mode });

  useEffect(() => active ? registerView((action) => {
    switch (action) {
      case "zoom-in": zoom.zoomIn(); break;
      case "zoom-out": zoom.zoomOut(); break;
      case "zoom-reset": zoom.reset(); break;
      case "fit-width": fit(); break;
      case "print": print(); break;
      case "export-pdf": exportPdf(); break;
      case "page-setup": pageSetup(); break;
      case "undo": case "redo": editorOf(doc.key)?.exec({ type: action }); break;
      case "select-all": editorOf(doc.key)?.exec({ type: "selectAll" }); break;
      case "comment": review.comment(); break;
      case "toggle-mode": setMode(doc.mode === "edit" ? "view" : "edit"); break;
    }
  }) : undefined);

  const levels: (MenuItem | null)[] = [
    { id: "fit", label: t("fitWidth"), checked: zoom.isFit, run: fit },
    null,
    ...[0.5, 0.75, 1, 1.25, 1.5, 2].map((level) => ({ id: String(level), label: percent(level), checked: !zoom.isFit && Math.abs(zoom.zoom - level) < 0.005, run: () => zoom.setZoom(level) })),
  ];
  return (
    <>
      <div className="segmented" role="group" aria-label={t("modeHint")}>
        <button type="button" aria-pressed={doc.mode === "view"} title={`${t("view")} (${key("E", true)})`} onClick={() => setMode("view")}><BookOpen /><span>{t("view")}</span></button>
        <button type="button" aria-pressed={doc.mode === "edit"} title={`${t("edit")} (${key("E", true)})`} onClick={() => setMode("edit")}><PencilLine /><span>{t("edit")}</span></button>
      </div>
      <div className="toolbar-spacer" />
      {/* A phone has two fingers for zooming, and the rest is in the menu. */}
      {!compact && <div className="toolbar-group">
        {page && <span className="page-field" title={t("page", page.current, page.total)}><b>{page.current}</b><span>/ {page.total}</span></span>}
        <div className="zoom-field">
          <button type="button" onClick={zoom.zoomOut} disabled={!zoom.canZoomOut} title={t("zoomOut")} aria-label={t("zoomOut")}><Minus /></button>
          <Dropdown label={t("zoomLevel")} className="zoom-value" button={percent(zoom.zoom)} items={levels} />
          <button type="button" onClick={zoom.zoomIn} disabled={!zoom.canZoomIn} title={t("zoomIn")} aria-label={t("zoomIn")}><Plus /></button>
        </div>
      </div>}
      {!compact && <div className="toolbar-divider" />}
      <div className="toolbar-group">
        {!compact && <button type="button" className="icon-button" aria-pressed={outline} title={t("togglePane")} aria-label={t("togglePane")} onClick={() => changeSettings({ outline: !outline })}><PanelLeft /></button>}
        <button type="button" className="icon-button" aria-pressed={search} title={`${t("find")} (${key("F")})`} aria-label={t("find")} onClick={() => setUi({ search: !search })}><Search /></button>
        {!compact && <button type="button" className="icon-button" title={`${t("print")} (${key("P")})`} aria-label={t("print")} onClick={print}><Printer /></button>}
        {!compact && <button type="button" className="icon-button review-button" aria-pressed={review.open} title={t("review")} aria-label={t("review")} onClick={review.toggle}><MessageSquareText />{review.count > 0 && <b>{review.count > 99 ? "99+" : review.count}</b>}</button>}
        <button type="button" className="icon-button assistant-button" aria-pressed={assistant} title={t("aiOpen")} aria-label={t("aiOpen")} onClick={() => setUi({ assistant: !assistant })}><Sparkles /><span>{t("aiTitle")}</span></button>
      </div>
      <button type="button" className={`${doc.dirty ? "primary-button" : "secondary-button"} save-button`} disabled={doc.busy} title={`${t("save")} (${key("S")})`} aria-label={t("save")} onClick={() => run("save")}><Save /><span>{t("save")}</span></button>
    </>
  );
}

export function Topbar({ doc, active = true, print, exportPdf, pageSetup, review }: { review?: Review; doc: Doc | null; active?: boolean; print?: () => void; exportPdf?: () => void; pageSetup?: () => void }) {
  const compact = useCompact();
  const { outline } = useSettings();
  const items: (MenuItem | null)[] = [
    { id: "new", label: t("newDocument"), icon: <FilePlus2 />, shortcut: key("N"), run: () => run("new") },
    { id: "open", label: t("openFile"), icon: <FolderOpen />, shortcut: key("O"), run: () => run("open") },
    ...(doc ? [
      { id: "saveAs", label: t("saveAs"), icon: <SaveAll />, shortcut: key("S", true), run: () => run("save-as") },
      ...(compact ? [{ id: "print", label: t("print"), icon: <Printer />, run: () => run("print") }] : []),
      { id: "exportPdf", label: t("exportPdf"), icon: <FileDown />, shortcut: key("P", true), run: () => run("export-pdf") },
      { id: "pageSetup", label: t("pageSetup"), icon: <FileSliders />, disabled: doc.mode === "view", run: () => run("page-setup") },
      { id: "password", label: t(doc.secret ? "passwordMenuChange" : "passwordMenu"), icon: <LockKeyhole />, run: () => run("password") },
      { id: "count", label: t("wordCount"), icon: <WholeWord />, run: () => run("word-count") },
      // On a phone the list of changes has it, and the menu has to fit the screen.
      ...(compact ? [] : [{ id: "track", label: t("trackChanges"), icon: <PenLine />, checked: doc.tracking, disabled: doc.mode === "view", run: () => void setTracking(doc.key, !doc.tracking) }]),
      ...(compact ? [
        null,
        { id: "outline", label: t("outline"), icon: <PanelLeft />, run: () => changeSettings({ outline: !outline }) },
        ...(review ? [{ id: "review", label: t("review"), icon: <MessageSquareText />, run: review.toggle }] : []),
        { id: "fit", label: t("fitWidth"), icon: <MoveHorizontal />, run: () => run("fit-width") },
        null,
      ] : []),
      { id: "close", label: t("closeDocument"), icon: <X />, shortcut: key("W"), run: () => run("close") },
    ] : []),
    null,
    { id: "settings", label: t("settings"), icon: <Settings />, shortcut: key(","), run: () => run("settings") },
    { id: "about", label: t("about"), icon: <Info />, run: () => run("about") },
  ];
  return (
    <header className={`topbar${native && isMac ? " window-buttons" : ""}`} data-tauri-drag-region="deep">
      {!(compact && doc) && <Brand />}
      {doc && <span className="file-label" title={doc.name}>{doc.name}{doc.dirty && <span className="dirty-dot" title={t("unsaved")} role="img" aria-label={t("unsaved")} />}</span>}
      {doc && doc.format !== "docx" && <span className="format-chip">{doc.format.toUpperCase()}</span>}
      {doc ? <DocumentControls doc={doc} active={active} print={print!} exportPdf={exportPdf!} pageSetup={pageSetup!} review={review!} /> : <div className="toolbar-spacer" />}
      {!doc && <button type="button" className="primary-button" onClick={() => run("open")}><FolderOpen />{t("open")}</button>}
      <Dropdown label={t("more")} className="icon-button menu-button" button={<Ellipsis />} items={items} />
    </header>
  );
}

export function Tabs() {
  const { docs, active } = useDocuments();
  const strip = useRef<HTMLDivElement>(null);
  // The braces matter: newer browsers return a promise here, which React would call as the cleanup.
  useEffect(() => { void strip.current?.querySelector(".tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [active, docs.length]);
  if (docs.length < 2) return null;
  const list: MenuItem[] = docs.map((doc) => ({
    id: doc.key, label: doc.name, icon: <FileText className={`format-icon ${doc.format}`} />, checked: doc.key === active, run: () => activate(doc.key),
  }));
  return (
    <div className="tabs">
      <div ref={strip} className="tab-strip" role="tablist">
        {docs.map((doc) => (
          <div key={doc.key} className={`tab${doc.key === active ? " active" : ""}`} onAuxClick={(event) => { if (event.button === 1) void closeDocument(doc.key); }}>
            <button type="button" role="tab" aria-selected={doc.key === active} title={doc.name} onClick={() => activate(doc.key)}>
              <FileText className={`format-icon ${doc.format}`} aria-hidden /><span className="tab-name">{doc.name}</span>
            </button>
            {doc.dirty && <span className="dirty-dot" title={t("unsaved")} role="img" aria-label={t("unsaved")} />}
            <button type="button" className="tab-close" aria-label={`${t("close")}: ${doc.name}`} onClick={() => void closeDocument(doc.key)}><X /></button>
          </div>
        ))}
      </div>
      <Dropdown label={t("openDocuments")} className="tab-count" button={<>{isAndroid ? docs.length : t("documentCount", docs.length)}<ChevronDown /></>} items={list} />
    </div>
  );
}
