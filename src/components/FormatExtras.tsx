// What we add to the Format menu of the editor.

import type { DocxEditorInstance } from "@docx-editor.dev/core/editor";
import { DocxEditor, useDocxEditor } from "@docx-editor.dev/react";
import type { Effects } from "../effects";
import { t } from "../i18n";
import { lineNumbersAt, setLineNumbers, type LineNumbers } from "../line-numbers";

const { Menu } = DocxEditor;
type Effect = "outline" | "shadow" | "emboss" | "imprint";
const EFFECTS: Effect[] = ["outline", "shadow", "emboss", "imprint"];
/** Letters are raised or sunk, or have an outline and a shadow, as in Word. */
const without = (effect: Effect): Effect[] => effect === "emboss" || effect === "imprint" ? EFFECTS.filter((one) => one !== effect) : ["emboss", "imprint"];

/** The menu closes itself after rows of its own only, but always for the Escape key. */
function choose(editor: DocxEditorInstance, action: () => void) {
  action();
  document.querySelector(".alwrite-menu [role=menu]")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  editor.focus();
}

function EffectRows() {
  const editor = useDocxEditor();
  const surface = editor?.surface;
  if (!surface) return null;
  const { anchor, head } = surface.state().selection;
  const caret = anchor.paragraphId === head.paragraphId && anchor.offset === head.offset;
  const from = anchor.paragraphId === head.paragraphId && head.offset < anchor.offset ? head : anchor;
  let effects: Effects = {};
  search: for (const page of surface.layout().pages) for (const block of page.fragments) {
    if (block.kind !== "paragraph" || block.paragraphId !== from.paragraphId) continue;
    for (const line of block.lines) for (const span of line.spans) {
      if (span.range.end > from.offset || (caret && span.range.end === from.offset)) { effects = (span.style as { effects?: Effects }).effects ?? {}; break search; }
    }
  }
  const locked = surface.editingMode() === "view";
  return EFFECTS.map((effect) => (
    <Menu.Row key={effect} active={Boolean(effects[effect])} disabled={locked} onSelect={() => choose(editor, () => surface.setRunProperties(effects[effect]
      ? [{ localName: effect, attributes: { val: "0" } }]
      : [{ localName: effect }, ...without(effect).filter((one) => effects[one]).map((one) => ({ localName: one, attributes: { val: "0" } }))]))}>{t(effect === "outline" ? "letterOutline" : effect)}</Menu.Row>
  ));
}

function LineNumberRows() {
  const editor = useDocxEditor();
  if (!editor?.surface) return null;
  const now = lineNumbersAt(editor)?.restart ?? null;
  const locked = editor.surface.editingMode() === "view";
  const choices: [LineNumbers["restart"] | null, string][] = [[null, t("lineNumbersNone")], ["continuous", t("lineNumbersContinuous")], ["newPage", t("lineNumbersPage")], ["newSection", t("lineNumbersSection")]];
  return choices.map(([restart, label]) => <Menu.Row key={label} selected active={now === restart} disabled={locked} onSelect={() => choose(editor, () => { if (now !== restart) setLineNumbers(editor, restart); })}>{label}</Menu.Row>);
}

/** In the grid of the icons beside them, 0 -960 960 960. */
const LETTER = ["M140-160l230-600h110l230 600H596l-54-150H308l-54 150H140Zm202-245h166l-83-232-83 232Z", "M800-840l32 78 78 32-78 32-32 78-32-78-78-32 78-32 32-78Z"];
const NUMBERED = ["M360-680v-80h480v80H360Zm0 240v-80h480v80H360Zm0 240v-80h480v80H360ZM150-640v-160h70v160h-70Zm0 240v-160h70v160h-70Zm0 240v-160h70v160h-70Z"];

export const FormatExtras = () => (
  <>
    <Menu.Separator />
    <Menu.Submenu label={t("textEffects")} paths={LETTER}><EffectRows /></Menu.Submenu>
    <Menu.Submenu label={t("lineNumbers")} paths={NUMBERED}><LineNumberRows /></Menu.Submenu>
  </>
);
