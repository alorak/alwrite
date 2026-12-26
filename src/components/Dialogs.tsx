import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { useDialogs, type Question } from "../dialogs";
import { t } from "../i18n";

export function Dialog({ eyebrow, title, onClose, className = "", children }: { eyebrow?: string; title: string; onClose: () => void; className?: string; children: ReactNode }) {
  const element = useRef<HTMLDialogElement>(null);
  // A layout effect, as closing gives the focus back only while the dialog is still in the page.
  useLayoutEffect(() => {
    const dialog = element.current!;
    dialog.showModal();
    // Enter gives the usual answer. Without one nothing looks chosen, not even the close button.
    (dialog.querySelector<HTMLElement>("input[autofocus]") ?? dialog.querySelector<HTMLElement>(".dialog-actions .primary-button") ?? dialog).focus();
    return () => dialog.close();
  }, []);
  // A field keeps what was typed when it loses the focus, so that has to happen first.
  const close = () => { if (element.current!.contains(document.activeElement)) (document.activeElement as HTMLElement).blur(); onClose(); };
  return (
    <dialog ref={element} tabIndex={-1} className={`dialog ${className}`} aria-label={title}
      onCancel={(event) => { event.preventDefault(); close(); }}
      onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className="dialog-body">
        <div className="dialog-top">
          <div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h2>{title}</h2></div>
          <button type="button" className="icon-button" onClick={close} aria-label={t("close")}><X /></button>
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
          <button key={choice.id} type="button" title={choice.note}
            className={choice.kind === "primary" ? "primary-button" : `secondary-button${choice.kind === "danger" ? " danger" : ""}`} onClick={() => question.answer(choice.id)}>
            {choice.label}
          </button>
        ))}
      </div>
    </Dialog>
  );
}

function FieldDialog({ question }: { question: Question }) {
  const [value, setValue] = useState("");
  const [shown, setShown] = useState(false);
  const secret = question.field === "password";
  const answer = secret ? value : value.trim();
  return (
    <Dialog eyebrow={question.eyebrow} title={question.title} onClose={() => question.answer(null)} className="ask-dialog">
      <form onSubmit={(event) => { event.preventDefault(); if (answer) question.answer(answer); }}>
        <p>{question.text}</p>
        <div className="setting password-field">
          <label htmlFor="dialog-field">{t(secret ? "password" : "author")}</label>
          <input id="dialog-field" type={shown || !secret ? "text" : "password"} value={value} maxLength={secret ? undefined : 100} autoFocus ref={(input) => input?.setAttribute("autofocus", "")} autoComplete="off" autoCapitalize={secret ? "off" : "words"} autoCorrect="off" spellCheck={false} onChange={(event) => setValue(event.target.value)} />
          {secret && <label className="check"><input type="checkbox" checked={shown} onChange={(event) => setShown(event.target.checked)} />{t("showPassword")}</label>}
        </div>
        <div className="dialog-actions">
          <button type="button" className="text-button" onClick={() => question.answer(null)}>{t("cancel")}</button>
          <button type="submit" className="primary-button" disabled={!answer}>{question.choices[0]!.label}</button>
        </div>
      </form>
    </Dialog>
  );
}

export function Dialogs() {
  const { questions, toast } = useDialogs();
  return (
    <>
      {questions[0] && (questions[0].field ? <FieldDialog key={questions[0].text + questions.length} question={questions[0]} />
        : <QuestionDialog key={questions[0].title + questions.length} question={questions[0]} />)}
      <div className="toast-region" role="status">{toast && <div key={toast.id} className="toast">{toast.text}</div>}</div>
    </>
  );
}
