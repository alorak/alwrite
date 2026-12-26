// What we add to the Insert and Format menus of the editor.

import type { DocxEditorInstance } from "@docx-editor.dev/core/editor";
import { DocxEditor, useDocxEditor } from "@docx-editor.dev/react";
import type { Effects } from "../effects";
import { t, type TextKey } from "../i18n";
import { run } from "../actions";
import { columnsAt, PAGE_BORDERS, pageBorderAt, setColumns, setPageBorder, type PageBorder } from "../sections";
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

function ColumnRows() {
  const editor = useDocxEditor();
  const surface = editor?.surface;
  if (!surface) return null;
  const now = columnsAt(surface);
  const locked = surface.editingMode() === "view";
  const names: TextKey[] = ["columnsOne", "columnsTwo", "columnsThree"];
  return (
    <>
      {names.map((name, index) => <Menu.Row key={name} selected active={now.count === index + 1} disabled={locked} onSelect={() => choose(editor, () => { if (now.count !== index + 1) setColumns(surface, { ...now, count: index + 1 }); })}>{t(name)}</Menu.Row>)}
      <Menu.Separator />
      <Menu.Row active={now.line} disabled={locked || now.count < 2} onSelect={() => choose(editor, () => setColumns(surface, { ...now, line: !now.line }))}>{t("columnsLine")}</Menu.Row>
    </>
  );
}

const BORDER_NAMES: Record<PageBorder, TextKey> = { none: "borderNone", thin: "borderThin", thick: "borderThick", double: "borderDouble", dashed: "borderDashed" };

function PageBorderRows() {
  const editor = useDocxEditor();
  const surface = editor?.surface;
  if (!surface) return null;
  const now = pageBorderAt(surface);
  const locked = surface.editingMode() === "view";
  return PAGE_BORDERS.map((border) => <Menu.Row key={border} selected active={now === border} disabled={locked} onSelect={() => choose(editor, () => setPageBorder(surface, border))}>{t(BORDER_NAMES[border])}</Menu.Row>);
}

/** In the grid of the icons beside them, 0 -960 960 960. */
const LETTER = ["M140-160l230-600h110l230 600H596l-54-150H308l-54 150H140Zm202-245h166l-83-232-83 232Z", "M800-840l32 78 78 32-78 32-32 78-32-78-78-32 78-32 32-78Z"];
const NUMBERED = ["M360-680v-80h480v80H360Zm0 240v-80h480v80H360Zm0 240v-80h480v80H360ZM150-640v-160h70v160h-70Zm0 240v-160h70v160h-70Zm0 240v-160h70v160h-70Z"];

const COLUMNS = ["M120-160v-640h720v640H120Zm80-80h240v-480H200v480Zm320 0h240v-480H520v480Z"];
const FRAME = ["M160-80v-800h640v800H160Zm80-80h480v-640H240v640Zm60-60v-520h360v520H300Zm50-50h260v-420H350v420Z"];

export const InsertExtras = () => {
  const editor = useDocxEditor();
  return (
    <>
      <Menu.Separator />
      <Menu.Row disabled={editor?.surface?.editingMode() === "view"} onSelect={() => choose(editor!, () => run("symbols"))}>{t("symbolMenu")}</Menu.Row>
    </>
  );
};

export const FormatExtras = () => (
  <>
    <Menu.Separator />
    <Menu.Submenu label={t("textEffects")} paths={LETTER}><EffectRows /></Menu.Submenu>
    <Menu.Submenu label={t("lineNumbers")} paths={NUMBERED}><LineNumberRows /></Menu.Submenu>
    <Menu.Submenu label={t("columns")} paths={COLUMNS}><ColumnRows /></Menu.Submenu>
    <Menu.Submenu label={t("pageBorder")} paths={FRAME}><PageBorderRows /></Menu.Submenu>
  </>
);
