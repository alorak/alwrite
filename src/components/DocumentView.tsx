import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { packagedFonts } from "@docx-editor.dev/fonts";
import { definePopup, DocxEditor, LocaleProvider, useChromeTranslate, useEditorState, useFonts, useZoom } from "@docx-editor.dev/react";
import type { DocxEditorInstance } from "@docx-editor.dev/core/editor";
import en from "@docx-editor.dev/i18n/en";
import tr from "@docx-editor.dev/i18n/tr";
import { Info, X } from "lucide-react";
import { useUi } from "../actions";
import { usePinchZoom } from "../android";
import { AssistantPanel } from "../ai/AssistantPanel";
import { toast } from "../dialogs";
import { changed, currentDocx, describeLosses, documentOf, setEditor, update, type Doc } from "../documents";
import { t, useLanguage } from "../i18n";
import { hidePageBreaks } from "../page-breaks";
import { choosePdf, isAndroid, printPage, writePdf } from "../platform";
import { useDark, useSettings } from "../settings";
import { OutlinePane } from "./OutlinePane";
import { PrintView } from "./PrintView";
import { SearchPanel } from "./SearchPanel";
import { selectFailure } from "./selectors";
import { Tabs, Topbar } from "./Topbar";

const CATALOGS = { en, tr };
const LOCALES = { en: "en-US", tr: "tr-TR" };
/** Whatever stands ready for the printer is printed, so only one document may do so. */
let printBusy = false;
const popups = {
  hyperlink: definePopup(DocxEditor.HyperLink),
  contentControl: definePopup(DocxEditor.ContentControl),
  equation: definePopup(DocxEditor.Equation),
  contextMenu: definePopup(DocxEditor.ContextMenu),
};

function EditorToolbar({ pageSetup }: { pageSetup: () => void }) {
  const translate = useChromeTranslate();
  const { Menu, Toolbar } = DocxEditor;
  return (
    <div className="format-bar">
      <Menu t={translate} preset={false} onPageSetup={pageSetup} className="alwrite-menu"><Menu.Insert /><Menu.Format /></Menu>
      {/* Zoom is in the bar above; reviewing is not part of this app. */}
      <Toolbar t={translate} className="alwrite-toolbar">
        <Toolbar.Group id="zoom" hidden />
        <Toolbar.Group id="review" hidden />
      </Toolbar>
    </div>
  );
}

function Notice({ doc }: { doc: Doc }) {
  const texts = [
    ...(doc.format === "doc" ? [t("docNotice")] : []),
    ...(doc.losses.length ? [`${t("lossTitle")}. ${t("lossIntro", describeLosses(doc.losses))}`] : []),
  ];
  if (!texts.length || doc.lossesSeen) return null;
  return (
    <div className="notice" role="note">
      <Info /><span>{texts.join(" ")}</span>
      <button type="button" className="icon-button" aria-label={t("close")} onClick={() => update(doc.key, { lossesSeen: true })}><X /></button>
    </div>
  );
}

function Workspace({ doc, active }: { doc: Doc; active: boolean }) {
  const { search, assistant } = useUi();
  const { outline } = useSettings();
  const failure = useEditorState(selectFailure);
  const [pageSetup, setPageSetup] = useState(false);
  const canvas = useRef<HTMLDivElement>(null);
  useEffect(() => hidePageBreaks(canvas.current!), []);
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
      setPrinting({ bytes: await currentDocx(doc.key), pdf });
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
      <Topbar doc={doc} active={active} print={print} exportPdf={exportPdf} pageSetup={openPageSetup} />
      <Tabs />
      {doc.mode === "edit" && <EditorToolbar pageSetup={openPageSetup} />}
      <Notice doc={doc} />
      <div className="workspace">
        {outline && <OutlinePane />}
        <div ref={canvas} className="canvas">
          <DocxEditor.Viewport className="alwrite-viewport"><DocxEditor.Content /></DocxEditor.Viewport>
          {active && search && <SearchPanel editable={doc.mode === "edit"} />}
          {failure && <div className="failure" role="alert"><strong>{t("errorEditor")}</strong><small>{failure.code}</small></div>}
          <DocxEditor.RefusalNotice />
        </div>
        {assistant && <AssistantPanel doc={doc} />}
      </div>
      <DocxEditor.PageSetupDialog open={pageSetup} onClose={() => setPageSetup(false)} />
      {printing && <PrintView bytes={printing.bytes} output={(width, height) => printing.pdf ? writePdf(printing.pdf, width, height) : printPage(width, height)} onDone={printed} />}
    </>
  );
}

export function DocumentView({ doc, active }: { doc: Doc; active: boolean }) {
  const language = useLanguage();
  const dark = useDark();
  const fonts = useFonts(packagedFonts());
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
        <DocxEditor.Root document={doc.bytes} fonts={fonts} mode={doc.mode} locale={LOCALES[language]} measurementUnit="cm" colorMode={dark ? "dark" : "light"}
          popups={popups} onReady={onReady} onChange={onChange} onFontError={console.error}>
          <Workspace doc={doc} active={active} />
        </DocxEditor.Root>
      </LocaleProvider>
    </div>
  );
}
