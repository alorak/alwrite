import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useDialogs, type Question } from "../dialogs";
import { t } from "../i18n";

export function Dialog({ eyebrow, title, onClose, className = "", children }: { eyebrow?: string; title: string; onClose: () => void; className?: string; children: ReactNode }) {
  const element = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = element.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={element} className={`dialog ${className}`} aria-label={title}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="dialog-body">
        <div className="dialog-top">
          <div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h2>{title}</h2></div>
          <button type="button" className="icon-button" onClick={onClose} aria-label={t("close")}><X /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

function QuestionDialog({ question }: { question: Question }) {
  return (
    <Dialog eyebrow={question.eyebrow} title={question.title} onClose={() => question.answer(null)} className="ask-dialog">
      <p>{question.text}</p>
      {question.items && <ul>{question.items.map((item) => <li key={item}>{item}</li>)}</ul>}
      <div className="dialog-actions">
        <button type="button" className="text-button" onClick={() => question.answer(null)}>{t("cancel")}</button>
        {[...question.choices].reverse().map((choice) => (
          <button key={choice.id} type="button" autoFocus={choice.kind === "primary"} title={choice.note}
            className={choice.kind === "primary" ? "primary-button" : `secondary-button${choice.kind === "danger" ? " danger" : ""}`} onClick={() => question.answer(choice.id)}>
            {choice.label}
          </button>
        ))}
      </div>
    </Dialog>
  );
}

export function Dialogs() {
  const { questions, toast } = useDialogs();
  return (
    <>
      {questions[0] && <QuestionDialog key={questions[0].title + questions.length} question={questions[0]} />}
      <div className="toast-region" role="status">{toast && <div key={toast.id} className="toast">{toast.text}</div>}</div>
    </>
  );
}
