import { useState } from "react";
import { setUi } from "../actions";
import { setPassword, type Doc } from "../documents";
import { t } from "../i18n";
import { Dialog } from "./Dialogs";

/** Word accepts no longer one. */
const LONGEST = 255;

export function PasswordDialog({ doc }: { doc: Doc }) {
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [shown, setShown] = useState(false);
  const close = () => setUi({ panel: null });
  const finish = (password: string | null) => { setPassword(doc.key, password); close(); };
  const different = !shown && second !== "" && !first.startsWith(second) && first !== second;
  const ready = first !== "" && (shown || first === second);
  const field = (id: string, label: string, value: string, change: (value: string) => void, start = false) => (
    <>
      <label htmlFor={id}>{label}</label>
      <input id={id} type={shown ? "text" : "password"} value={value} maxLength={LONGEST} ref={start ? (input) => input?.setAttribute("autofocus", "") : undefined} autoComplete="new-password" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(event) => change(event.target.value)} />
    </>
  );
  return (
    <Dialog title={t(doc.secret ? "passwordChange" : "passwordSet")} onClose={close} className="ask-dialog">
      <form onSubmit={(event) => { event.preventDefault(); if (ready) finish(first); }}>
        <p>{t("passwordSetText")}</p>
        <div className="setting password-field">
          {field("new-password", t(doc.secret ? "passwordNew" : "password"), first, setFirst, true)}
          {!shown && field("new-password-again", t("passwordAgain"), second, setSecond)}
          <label className="check"><input type="checkbox" checked={shown} onChange={(event) => setShown(event.target.checked)} />{t("showPassword")}</label>
          {different && <small role="alert">{t("passwordDifferent")}</small>}
        </div>
        <div className="dialog-actions">
          {doc.secret && <button type="button" className="secondary-button danger" onClick={() => finish(null)}>{t("passwordRemove")}</button>}
          <button type="button" className="text-button" onClick={close}>{t("cancel")}</button>
          <button type="submit" className="primary-button" disabled={!ready}>{t(doc.secret ? "passwordChange" : "passwordSet")}</button>
        </div>
      </form>
    </Dialog>
  );
}
