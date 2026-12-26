// Numbers beside the lines (w:lnNumType, ECMA-376 17.6.8). The editor keeps the
// setting but knows nothing of it. Its layout says which lines there are; the
// numbers are written on the painted lines as an attribute that the style sheet
// shows, so the text, the caret and the clipboard never meet them.

import type { DocxEditorInstance } from "@docx-editor.dev/core/editor";
import { attribute, child, children, type Element } from "./charts/read";

type Surface = NonNullable<DocxEditorInstance["surface"]>;
type Layout = ReturnType<Surface["layout"]>;
type Fragment = Extract<Layout["pages"][number]["fragments"][number], { kind: "paragraph" }>;

/** `every` is 0 without numbers. `distance` is in points, null for automatic. */
export interface LineNumbers { every: number; first: number; distance: number | null; restart: "newPage" | "newSection" | "continuous" }
interface Section { numbers: LineNumbers | null; columns: number }
interface Sections { list: Section[]; of: Map<string, number>; numbered: boolean }

function sectionOf(properties: Element | null): Section {
  const element = child(properties, "lnNumType");
  const whole = (name: string) => { const value = attribute(element, name); return value && /^\d+$/.test(value) ? Number(value) : 0; };
  const restart = attribute(element, "restart");
  const cols = child(properties, "cols");
  return {
    columns: Number(attribute(cols, "num")) || children(cols, "col").length || 1,
    numbers: whole("countBy") > 0 ? {
      every: whole("countBy"),
      first: whole("start") + 1, // Word stores one less than it says.
      distance: whole("distance") ? whole("distance") / 20 : null,
      restart: restart === "newSection" || restart === "continuous" ? restart : "newPage",
    } : null,
  };
}

const known = new WeakMap<Element, Sections>();

/** Which section each paragraph of the text belongs to. Those in tables have no numbers. */
export function sectionsOf(root: Element): Sections {
  const before = known.get(root);
  if (before) return before;
  const list: Section[] = [];
  const of = new Map<string, number>();
  const walk = (parent: Element) => {
    for (const one of children(parent)) {
      if (one.localName === "p") {
        of.set((one as { id: string }).id, list.length);
        const properties = child(one, "pPr", "sectPr");
        if (properties) list.push(sectionOf(properties));
      } else if (one.localName === "sectPr") list.push(sectionOf(one));
      else if (one.localName !== "tbl") walk(one);
    }
  };
  walk(root.localName === "body" ? root : child(root, "body") ?? root);
  if (!list.length || [...of.values()].some((index) => index >= list.length)) list.push(sectionOf(null));
  const result = { list, of, numbered: list.some((section) => section.numbers) };
  known.set(root, result);
  return result;
}

const isOff = (value: string | undefined) => value === "0" || value === "false" || value === "off";
const silent = (fragment: Fragment) => fragment.props.some((one) => one.localName === "suppressLineNumbers" && !isOff(one.attributes?.val as string | undefined));

export interface Numbered { text: string; /** From the start of the line to the end of its number, in points. */ gap: number; baseline: number; family: string | null }

/** The numbers of all lines that show one, by the page and the name of the line. */
export function numberLines(layout: Pick<Layout, "pages">, { list, of }: Sections): Map<number, Map<string, Numbered>> {
  const found = new Map<number, Map<string, Numbered>>();
  let count: number | null = null;
  let section = -1;
  layout.pages.forEach((page, index) => {
    let fresh = true;
    const lines = new Map<string, Numbered>();
    for (const fragment of page.fragments) {
      if (fragment.kind !== "paragraph" || fragment.outOfFlow || fragment.positionedFrame) continue;
      const at = of.get(fragment.paragraphId);
      const { numbers, columns } = list[at ?? -1] ?? { numbers: null, columns: 1 };
      if (!numbers || silent(fragment)) continue;
      if (count === null || (numbers.restart === "newPage" && fresh) || (numbers.restart === "newSection" && at !== section)) count = numbers.first;
      fresh = false;
      section = at!;
      for (const line of fragment.lines) {
        if (count % numbers.every === 0) {
          lines.set(line.id, {
            text: String(count), baseline: line.baseline, family: line.spans[0]?.style.fontFamily ?? null,
            gap: line.contentX - (fragment.box.x - fragment.indent.left) + (numbers.distance ?? (columns > 1 ? 9 : 18)),
          });
        }
        count++;
      }
    }
    if (lines.size) found.set(index, lines);
  });
  return found;
}

/** How the numbers look: the style of that name, on top of the document's own font. */
function lookOf({ session }: Surface) {
  const base = session.effectiveRunDefaults("");
  const styles = children(session.stylesRoot() as Element | null, "style");
  const style = styles.find((one) => attribute(child(one, "name"), "val")?.toLowerCase() === "line number");
  const own = child(style, "rPr");
  const color = attribute(child(own, "color"), "val");
  const on = (name: string) => { const element = child(own, name); return !!element && !isOff(attribute(element, "val") ?? undefined); };
  return {
    family: attribute(child(own, "rFonts"), "ascii") ?? base.fontFamily,
    size: (Number(attribute(child(own, "sz"), "val")) || base.fontSizeHalfPoints || 20) / 2,
    color: color && /^[0-9a-f]{6}$/i.test(color) ? `#${color}` : "#000000",
    weight: on("b") ? "bold" : "normal", slant: on("i") ? "italic" : "normal",
  };
}

let context: CanvasRenderingContext2D | undefined;

function paint(root: HTMLElement, surface: Surface) {
  const sections = sectionsOf(surface.session.part().root as Element);
  if (!sections.numbered) {
    root.querySelectorAll("[data-line-number]").forEach((line) => line.removeAttribute("data-line-number"));
    return;
  }
  const layout = surface.layout();
  const numbers = numberLines(layout, sections);
  const look = lookOf(surface);
  const pages = [...root.querySelectorAll<HTMLElement>(".docx-page[data-page-index]")];
  const painted = pages.flatMap((page) => {
    const wanted = numbers.get(Number(page.dataset.pageIndex));
    const sheet = layout.pages[Number(page.dataset.pageIndex)];
    const scale = sheet ? parseFloat(page.style.width) / sheet.box.width : 0;
    return [...page.querySelectorAll<HTMLElement>(".docx-page-content .docx-line[data-line-id]")].map((line) => ({ line, scale, number: wanted?.get(line.dataset.lineId!) }));
  });
  // The editor gives its fonts names of its own; text in the font of the numbers tells which.
  let family = "";
  for (const { line, number } of painted) {
    const run = number && line.querySelector<HTMLElement>(".layout-run-text");
    if (!run) continue;
    family ||= run.style.fontFamily;
    if (number.family === look.family) { family = run.style.fontFamily; break; }
  }
  family ||= look.family ?? "serif";
  context ??= document.createElement("canvas").getContext("2d")!;
  context.font = `${look.slant} ${look.weight} 100px ${family}`;
  const ascent = context.measureText("0").fontBoundingBoxAscent / 100 * look.size;
  const round = (value: number) => `${Math.round(value * 100) / 100}px`;
  for (const { line, scale, number } of painted) {
    if (!number || !scale) { line.removeAttribute("data-line-number"); continue; }
    line.dataset.lineNumber = number.text;
    const set = (name: string, value: string) => { if (line.style.getPropertyValue(name) !== value) line.style.setProperty(name, value); };
    set("--line-gap", round(number.gap * scale));
    set("--line-top", round((number.baseline - ascent) * scale));
    set("--line-font", `${look.slant} ${look.weight} ${round(look.size * scale)}/normal ${family}`);
    set("--line-color", look.color);
  }
}

/** Numbers the lines below this element, now and whenever they are painted again. */
export function showLineNumbers(root: HTMLElement, editor: DocxEditorInstance): () => void {
  let waiting = false;
  const update = () => {
    if (waiting) return;
    waiting = true;
    // Before the next picture, but after everything that is being changed now.
    queueMicrotask(() => { waiting = false; if (editor.surface) paint(root, editor.surface); });
  };
  const observer = new MutationObserver(update);
  observer.observe(root, { childList: true, subtree: true });
  const stop = editor.on("change", update);
  update();
  return () => { observer.disconnect(); stop(); };
}

/** The numbers of the section with the caret. */
export function lineNumbersAt(editor: DocxEditorInstance): LineNumbers | null {
  const { surface } = editor;
  if (!surface) return null;
  const { list, of } = sectionsOf(surface.session.part().root as Element);
  return list[of.get(surface.state().selection.head.paragraphId) ?? list.length - 1]?.numbers ?? null;
}

/** Every line or none, for the whole document; what else is set for a section stays. */
export function setLineNumbers(editor: DocxEditorInstance, restart: LineNumbers["restart"] | null): boolean {
  const before = lineNumbersAt(editor);
  const lineNumbers = restart && {
    countBy: before?.every ?? 1, restart,
    ...(before && before.first > 1 ? { start: before.first - 1 } : {}),
    ...(before?.distance ? { distance: Math.round(before.distance * 20) } : {}),
  };
  // Our own addition to the command, see scripts/patch-editor.mjs.
  return editor.surface!.setSectionProperties({ lineNumbers } as Parameters<Surface["setSectionProperties"]>[0]);
}
