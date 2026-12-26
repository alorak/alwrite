import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { packagedFonts } from "@docx-editor.dev/fonts";
import { definePopup, DocxEditor, LocaleProvider, useChromeTranslate, useDocxEditor, useEditorState, useFonts, usePaneRequest, useZoom } from "@docx-editor.dev/react";
import type { DocxEditorInstance } from "@docx-editor.dev/core/editor";
import en from "@docx-editor.dev/i18n/en";
import tr from "@docx-editor.dev/i18n/tr";
import { Info, MessageSquarePlus, X } from "lucide-react";
import { run, setUi, useUi } from "../actions";
import { installCharts } from "../charts";
import { usePinchZoom } from "../android";
import { AssistantPanel } from "../ai/AssistantPanel";
import { toast } from "../dialogs";
import { setTheme } from "../effects";
import { changed, describeLosses, documentOf, editorDocx, rebuild, setEditor, stopProtection, update, type Doc } from "../documents";
import { hasPassword } from "../formats";
import { t, useLanguage } from "../i18n";
import { showLineNumbers } from "../line-numbers";
import { hidePageBreaks } from "../page-breaks";
import { choosePdf, isAndroid, isMac, printPage, writePdf } from "../platform";
import { displayMode, MODULES, useRemarks } from "../review";
import { changeSettings, useCompact, useDark, useSettings } from "../settings";
import { askAuthor } from "../tracking";
import { FormatExtras, InsertExtras } from "./FormatExtras";
import { OutlinePane } from "./OutlinePane";
import { PrintView } from "./PrintView";
import { ReviewPane } from "./ReviewPane";
import { SearchPanel } from "./SearchPanel";
import { selectChart, selectFailure, selectHasSelection, selectLocked, selectProtection, selectViewing } from "./selectors";
import { Tabs, Topbar } from "./Topbar";
import { StatusBar } from "./WordCount";

const CATALOGS = { en, tr };
const LOCALES = { en: "en-US", tr: "tr-TR" };
/** Whatever stands ready for the printer is printed, so only one document may do so. */
let printBusy = false;
const popups = {
  hyperlink: definePopup(DocxEditor.HyperLink),
  contentControl: definePopup(DocxEditor.ContentControl),
  equation: definePopup(DocxEditor.Equation),
  contextMenu: definePopup(TextMenu),
};

/** What a right click offers, with one thing of our own. */
function TextMenu(props: Parameters<typeof DocxEditor.ContextMenu>[0]) {
  const selected = useEditorState(selectHasSelection);
  const viewing = useEditorState(selectViewing);
  return (
    <DocxEditor.ContextMenu {...props}>
      {selected && !viewing && <DocxEditor.ContextMenu.Item label={t("addComment")} icon={<MessageSquarePlus size={18} strokeWidth={1.8} />} shortcut={isMac ? "⌥⌘M" : "Ctrl+Alt+M"} onSelect={() => run("comment")} />}
    </DocxEditor.ContextMenu>
  );
}

function EditorToolbar({ pageSetup }: { pageSetup: () => void }) {
  const translate = useChromeTranslate();
  const { Menu, Toolbar } = DocxEditor;
  const locked = useEditorState(selectLocked);
  return (
    <div className={locked ? "format-bar locked" : "format-bar"}>
      <Menu t={translate} preset={false} onPageSetup={pageSetup} className="alwrite-menu"><Menu.Insert><InsertExtras /></Menu.Insert><Menu.Format><FormatExtras /></Menu.Format></Menu>
      {/* Zoom is in the bar above; reviewing has a pane. */}
      <Toolbar t={translate} className="alwrite-toolbar">
        <Toolbar.Group id="zoom" hidden />
        <Toolbar.Group id="review" hidden />
      </Toolbar>
    </div>
  );
}

function Notice({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <div className="notice" role="note">
      <Info />{children}
      <button type="button" className="icon-button" aria-label={t("close")} onClick={onClose}><X /></button>
    </div>
  );
}

function LossNotice({ doc }: { doc: Doc }) {
  const texts = [
    ...(doc.repaired ? [t("repairedNotice")] : []),
    ...(doc.secret && !doc.newSecret ? [t("secretNotice")] : []),
    ...(doc.format === "doc" ? [t("docNotice")] : []),
    ...(doc.losses.length ? [`${t("lossTitle")}. ${t("lossIntro", describeLosses(doc.losses))}`] : []),
  ];
  if (!texts.length || doc.lossesSeen) return null;
  return <Notice onClose={() => update(doc.key, { lossesSeen: true })}><span>{texts.join(" ")}</span></Notice>;
}

/** Says why typing does nothing in some documents, and offers the way out where there is one. */
function ProtectionNotice({ doc }: { doc: Doc }) {
  const whole = useEditorState(selectProtection);
  const { author } = useSettings();
  const editor = useDocxEditor();
  const parts = doc.undo?.protection;
  if (doc.mode !== "edit" || doc.protectionSeen) return null;
  if (!parts && (!whole || whole.edit === "trackedChanges")) {
    return doc.tracking && !author && <Notice onClose={() => update(doc.key, { protectionSeen: true })}><span>{t("trackedNotice")}</span><button type="button" className="secondary-button small" onClick={() => void askAuthor().then(() => editor?.focus())}>{t("enterName")}</button></Notice>;
  }
  const password = parts ? hasPassword(parts) : whole!.password;
  return (
    <Notice onClose={() => update(doc.key, { protectionSeen: true })}>
      <span>{t(parts ? "protectedParts" : whole!.edit === "forms" ? "protectedForms" : "protectedRead")}{password && !parts && ` ${t("protectedPassword")}`}</span>
      {!password && <button type="button" className="secondary-button small" onClick={() => void stopProtection(doc.key)}>{t("stopProtection")}</button>}
    </Notice>
  );
}

function Workspace({ doc, active }: { doc: Doc; active: boolean }) {
  const { search, assistant, review: overlay } = useUi();
  const { outline, review, changes } = useSettings();
  const compact = useCompact();
  const remarks = useRemarks();
  // Documents without comments open without the list, until somebody wants to write one.
  const showReview = active && overlay || !compact && review && remarks.length > 0;
  const openReview = (open: boolean) => { setUi({ review: open }); if (!compact) changeSettings({ review: open }); };
  const [composing, setComposing] = useState(false);
  const editor = useDocxEditor();
  const comment = () => {
    if (doc.mode === "view") return;
    openReview(true);
    if (!editor!.snapshot().selectionCollapsed) setComposing(true);
  };
  const chart = useEditorState(selectChart);
  const [chartPane, setChartPane] = useState(false);
  usePaneRequest(() => setChartPane(true));
  useEffect(() => { editor?.exec({ type: "setReviewDisplayMode", mode: displayMode(changes) }); }, [editor, changes]);
  const failure = useEditorState(selectFailure);
  const broken = Boolean(failure);
  useEffect(() => { if (broken) void rebuild(doc.key); }, [broken, doc.key]);
  const [pageSetup, setPageSetup] = useState(false);
  const canvas = useRef<HTMLDivElement>(null);
  useEffect(() => hidePageBreaks(canvas.current!), []);
  useEffect(() => editor ? showLineNumbers(canvas.current!, editor) : undefined, [editor]);
  useEffect(() => { if (editor) setTheme(canvas.current!, editor); }, [editor]);
  usePinchZoom(canvas, useZoom());
  /** `pdf` is the name of the file to write; without one it goes to the printer. */
  const [printing, setPrinting] = useState<{ bytes: Uint8Array; pdf: string | null } | null>(null);

  const start = useCallback(async (toPdf: boolean) => {
    if (printBusy) return;
    printBusy = true;
    let ready = false;
    try {
      const { name, file } = documentOf(doc.key)!;
      const pdf = toPdf ? await choosePdf(name.replace(/\.\w+$/, "") + ".pdf", file) : null;
      // Given up, or the document was closed meanwhile.
      if ((toPdf && !pdf) || !documentOf(doc.key)) return;
      toast(t(pdf ? "exporting" : "printing"));
      setPrinting({ bytes: await editorDocx(doc.key), pdf });
      ready = true;
    } catch (error) {
      toast(t(toPdf ? "exportFailed" : "printFailed", String(error)));
    } finally {
      if (!ready) printBusy = false;
    }
  }, [doc.key]);
  const print = useCallback(() => void start(false), [start]);
  const exportPdf = useCallback(() => void start(true), [start]);
  const printed = (error?: string) => {
    printBusy = false;
    setPrinting(null);
    const pdf = printing?.pdf;
    if (error) toast(t(pdf ? "exportFailed" : "printFailed", error));
    else if (pdf) toast(t("exported", pdf));
  };
  useEffect(() => () => { if (printing) printBusy = false; }, [printing]); // Closed in between.
  const openPageSetup = useCallback(() => setPageSetup(true), []);

  return (
    <>
      <Topbar doc={doc} active={active} print={print} exportPdf={exportPdf} pageSetup={openPageSetup} review={{ count: remarks.filter(({ item }) => changes || item.kind === "comment").length, open: showReview, toggle: () => openReview(!showReview), comment }} />
      <Tabs />
      {doc.mode === "edit" && <EditorToolbar pageSetup={openPageSetup} />}
      <LossNotice doc={doc} />
      <ProtectionNotice doc={doc} />
      <div className="workspace">
        {outline && <OutlinePane />}
        <div ref={canvas} className="canvas">
          <DocxEditor.Viewport className="alwrite-viewport"><DocxEditor.Content /></DocxEditor.Viewport>
          {active && search && <SearchPanel editable={doc.mode === "edit"} />}
          {failure && <div className="failure" role="alert"><strong>{t("errorEditor")}</strong><small>{failure.code}</small></div>}
          <DocxEditor.RefusalNotice />
        </div>
        {chartPane && chart ? <DocxEditor.SidePanel className="chart-pane" onClose={() => setChartPane(false)} />
          : showReview && <ReviewPane doc={doc} remarks={remarks} composing={composing} setComposing={setComposing} onClose={() => openReview(false)} />}
        {assistant && <AssistantPanel doc={doc} />}
      </div>
      {!compact && <StatusBar active={active} />}
      <DocxEditor.PageSetupDialog open={pageSetup} onClose={() => setPageSetup(false)} />
      {printing && <PrintView bytes={printing.bytes} changes={changes} output={(width, height) => printing.pdf ? writePdf(printing.pdf, width, height) : printPage(width, height)} onDone={printed} />}
    </>
  );
}

export function DocumentView({ doc, active }: { doc: Doc; active: boolean }) {
  const language = useLanguage();
  const dark = useDark();
  const fonts = useFonts(packagedFonts());
  useMemo(() => installCharts(LOCALES[language]), [language]);
  const { changes, author } = useSettings();
  const [editor, setReady] = useState<DocxEditorInstance | null>(null);
  const onReady = useCallback((ready: unknown) => { setEditor(doc.key, ready as DocxEditorInstance); setReady(ready as DocxEditorInstance); }, [doc.key]);
  const onChange = useCallback((change: { source?: string }) => { if (!change.source) changed(doc.key); }, [doc.key]);
  const className = useMemo(() => `docx-editor alwrite${dark ? " dark" : ""} document-view${active ? "" : " in-background"}`, [dark, active]);
  // Hidden documents keep their size, so nothing is laid out again when they return.
  useEffect(() => { if (active) window.dispatchEvent(new Event("resize")); }, [active]);
  // Typing goes to the document on the screen, never to one behind it.
  // On Android that would bring up the keyboard over a page nobody has read yet.
  useEffect(() => { if (active && !isAndroid && !document.querySelector("dialog[open]")) editor?.focus(); }, [active, editor]);
  return (
    <div className={className} inert={!active}>
      <LocaleProvider i18n={CATALOGS[language]}>
        <DocxEditor.Root document={doc.bytes} fonts={fonts} mode={doc.mode === "edit" && doc.tracking && author ? "suggesting" : doc.mode} author={author || undefined} locale={LOCALES[language]} measurementUnit="cm" colorMode={dark ? "dark" : "light"}
          modules={MODULES} reviewDisplayMode={displayMode(changes)} popups={popups} onReady={onReady} onChange={onChange} onFontError={console.error}>
          <Workspace doc={doc} active={active} />
        </DocxEditor.Root>
      </LocaleProvider>
    </div>
  );
}
