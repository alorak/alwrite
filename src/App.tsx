import { useEffect, useState } from "react";
import { FileUp } from "lucide-react";
import { getUi, onKeyDown, runOnce, setUi, useUi } from "./actions";
import { Dialogs } from "./components/Dialogs";
import { DocumentView } from "./components/DocumentView";
import { PasswordDialog } from "./components/PasswordDialog";
import { SettingsDialog, AboutDialog } from "./components/Settings";
import { SymbolDialog } from "./components/SymbolDialog";
import { Topbar } from "./components/Topbar";
import { Welcome } from "./components/Welcome";
import { WordCountDialog } from "./components/WordCount";
import { openDropped, start, useDocuments } from "./documents";
import { t, useLanguage } from "./i18n";
import { onHostAction, setTitle } from "./platform";

const holdsFiles = (event: DragEvent) => Array.from(event.dataTransfer?.items ?? []).some((item) => item.kind === "file" && !item.type.startsWith("image/"));

export function App() {
  useLanguage();
  const { docs, active, loading } = useDocuments();
  const { panel } = useUi();
  const [dropping, setDropping] = useState(false);

  useEffect(() => {
    const stop = onHostAction(({ action }) => runOnce(action, "menu"));
    void start().catch(console.error);
    // Before the editor sees the keys.
    window.addEventListener("keydown", onKeyDown, true);
    const over = (event: DragEvent) => {
      if (!holdsFiles(event)) return; // Pictures go into the document, text moves within it.
      event.preventDefault();
      event.stopPropagation();
      setDropping(true);
    };
    const leave = (event: DragEvent) => { if (!event.relatedTarget) setDropping(false); };
    const drop = (event: DragEvent) => {
      setDropping(false);
      if (!holdsFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      void openDropped([...event.dataTransfer!.files]);
    };
    window.addEventListener("dragover", over, true);
    window.addEventListener("dragleave", leave, true);
    window.addEventListener("drop", drop, true);
    return () => {
      stop();
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("dragover", over, true);
      window.removeEventListener("dragleave", leave, true);
      window.removeEventListener("drop", drop, true);
    };
  }, []);

  const doc = docs.find((entry) => entry.key === active);
  useEffect(() => { setTitle(doc ? `${doc.name} – alwrite` : "alwrite").catch(console.error); }, [doc?.name]);
  useEffect(() => { if (!docs.length && getUi().search) setUi({ search: false }); }, [docs.length]);

  return (
    <div className="app-shell">
      {!docs.length && <><Topbar doc={null} /><Welcome /></>}
      {docs.map((entry) => <DocumentView key={entry.key} doc={entry} active={entry.key === active} />)}
      {loading && <div className="loading-indicator" role="status"><span className="loading-spinner" aria-hidden />{t("loading")}</div>}
      {dropping && <div className="drop-overlay"><div><FileUp size={62} strokeWidth={1.4} /><strong>{t("dropHere")}</strong><small>DOCX · DOC · ODT</small></div></div>}
      {panel === "settings" && <SettingsDialog />}
      {panel === "about" && <AboutDialog />}
      {doc && panel === "word-count" && <WordCountDialog doc={doc} />}
      {doc && panel === "symbols" && <SymbolDialog doc={doc} />}
      {doc && panel === "password" && <PasswordDialog doc={doc} />}
      <Dialogs />
    </div>
  );
}
