import { useEffect, useState } from "react";
import { FilePlus2, FileText, FolderOpen } from "lucide-react";
import { run } from "../actions";
import { toast } from "../dialogs";
import { t } from "../i18n";
import { clearRecents, openRecent, recents, type Recent } from "../platform";

export function Welcome() {
  const [list, setList] = useState<Recent[]>([]);
  useEffect(() => { void recents().then(setList, console.error); }, []);
  const open = async (entry: Recent) => {
    if (await openRecent(entry.key)) return;
    toast(t("missing", entry.name));
    setList(await recents());
  };
  return (
    <main className="welcome">
      <div className="empty-state">
        <div className="welcome-icon" aria-hidden>
          <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M44 30V22L34 10H20a5 5 0 0 0-5 5v34a5 5 0 0 0 5 5h10" /><path d="M34 10v12h10M23 32h12M23 40h7" /><path d="m36 54 1.6-7.2L49.8 34.6a3.6 3.6 0 0 1 5.1 5.1L42.7 51.9z" /></svg>
        </div>
        <span className="eyebrow">{t("welcomeEyebrow")}</span>
        <h1>{t("welcomeTitle")}</h1>
        <p>{t("welcomeText")}</p>
        <div className="empty-actions">
          <button type="button" className="empty-open" onClick={() => run("open")}><FolderOpen />{t("openFile")}</button>
          <button type="button" className="empty-new" onClick={() => run("new")}><FilePlus2 />{t("newDocument")}</button>
        </div>
        <span className="drop-hint">{t("welcomeDrop")}</span>
        {list.length > 0 && (
          <section className="recent" aria-label={t("recent")}>
            <div className="recent-head"><h2>{t("recent")}</h2><button type="button" className="text-button" onClick={() => void clearRecents().then(() => setList([]))}>{t("clearRecent")}</button></div>
            <ul>{list.map((entry) => (
              <li key={entry.key}><button type="button" onClick={() => void open(entry)}><FileText /><span><strong>{entry.name}</strong><small>{entry.folder}</small></span></button></li>
            ))}</ul>
          </section>
        )}
      </div>
    </main>
  );
}
