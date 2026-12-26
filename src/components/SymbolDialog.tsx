import { useState } from "react";
import { setUi } from "../actions";
import { editorOf, type Doc } from "../documents";
import { t, type TextKey } from "../i18n";
import { changeSettings, useSettings } from "../settings";
import { Dialog } from "./Dialogs";

const GROUPS: [TextKey, string][] = [
  ["symbolsCommon", "© ® ™ § ¶ † ‡ • · … – — ‰ ° ′ ″ « » ‹ › “ ” „ ‘ ’ ‚ ¿ ¡ № ª º ¹ ² ³ ⁴ ₁ ₂ ₃"],
  ["symbolsCurrency", "₺ € $ £ ¥ ¢ ₽ ₹ ₩ ₪ ₴ ₼ ₿ ¤"],
  ["symbolsMath", "± × ÷ − ≠ ≈ ≡ ≤ ≥ < > ∞ √ ∛ ∑ ∏ ∫ ∂ ∆ ∇ ½ ⅓ ⅔ ¼ ¾ ⅕ ⅛ ⅜ ⅝ ⅞ ∈ ∉ ∩ ∪ ⊂ ⊃ ⊆ ∅ ∀ ∃ ¬ ∧ ∨ ∠ ⊥ ∥ ∴"],
  ["symbolsArrows", "← → ↑ ↓ ↔ ↕ ↖ ↗ ↘ ↙ ⇐ ⇒ ⇑ ⇓ ⇔ ↩ ↪ ↵"],
  ["symbolsShapes", "✓ ✗ ☐ ☑ ☒ ★ ☆ ● ○ ■ □ ▪ ▫ ▲ △ ▼ ▽ ► ◄ ◆ ◇ ♠ ♣ ♥ ♦ ♪ ☎ ✉ ☞"],
  ["symbolsGreek", "α β γ δ ε ζ η θ ι κ λ μ ν ξ ο π ρ σ ς τ υ φ χ ψ ω Α Β Γ Δ Ε Ζ Η Θ Ι Κ Λ Μ Ν Ξ Ο Π Ρ Σ Τ Υ Φ Χ Ψ Ω"],
  ["symbolsLetters", "â î û Â Î Û á à ä ã å æ é è ê ë í ì ï ñ ó ò ô õ ø œ ú ù ß Á À Ä Ã Å Æ É È Ê Ë Í Ì Ï Ñ Ó Ò Ô Õ Ø Œ Ú Ù"],
];
const RECENT = 14;

/** Stays open, as more than one is often needed. */
export function SymbolDialog({ doc }: { doc: Doc }) {
  const { symbols } = useSettings();
  // The row must not change under the pointer while symbols are being picked.
  const [recent] = useState(symbols);
  const [last, setLast] = useState("");
  const insert = (symbol: string) => {
    if (!editorOf(doc.key)?.exec({ type: "insertText", text: symbol }).ok) return setLast(t("symbolRefused"));
    setLast(t("symbolInserted", symbol));
    changeSettings({ symbols: [symbol, ...symbols.filter((other) => other !== symbol)].slice(0, RECENT) });
  };
  const groups: [string, string[]][] = [...(recent.length ? [[t("symbolsRecent"), recent] as [string, string[]]] : []), ...GROUPS.map(([key, list]): [string, string[]] => [t(key), list.split(" ")])];
  return (
    <Dialog title={t("symbols")} className="symbol-dialog" onClose={() => { setUi({ panel: null }); setTimeout(() => editorOf(doc.key)?.focus()); }}>
      <div className="symbol-groups">
        {groups.map(([label, list]) => (
          <section key={label} aria-label={label}>
            <h3>{label}</h3>
            <div className="symbol-grid">{list.map((symbol) => <button key={symbol} type="button" onClick={() => insert(symbol)}>{symbol}</button>)}</div>
          </section>
        ))}
      </div>
      <p className="fine-print" role="status">{last || t("symbolsHint")}</p>
    </Dialog>
  );
}
