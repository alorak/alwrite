// Counts words the way Word does: whatever stands between spaces, in the text,
// its tables and text boxes and the notes, but not in headers and footers.

import type { DocxEditorInstance } from "@docx-editor.dev/core/editor";
import { attribute, type Element } from "./charts/read";

export interface Counts { words: number; /** Without spaces. */ letters: number; characters: number; paragraphs: number }
const NOTHING: Counts = { words: 0, letters: 0, characters: 0, paragraphs: 0 };

/** Chinese and Japanese have no spaces; there every character counts as a word. */
const WORDS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu;
const add = (a: Counts, b: Counts): Counts => ({ words: a.words + b.words, letters: a.letters + b.letters, characters: a.characters + b.characters, paragraphs: a.paragraphs + b.paragraphs });

function countLine(line: string): Counts {
  if (!line) return NOTHING;
  const letters = [...line.replace(/\s+/g, "")].length;
  return { words: line.match(WORDS)?.length ?? 0, letters, characters: letters + (line.match(/\s/g)?.length ?? 0), paragraphs: letters ? 1 : 0 };
}

/** Every line is a paragraph. */
export const countText = (text: string) => text.split(/\r\n|[\n\r\f]/).map(countLine).reduce(add, NOTHING);

type Node = Element["children"][number];
/** Properties, deleted text, the code behind fields, and the second copy of drawings for old programs. */
const SKIPPED = new Set(["pPr", "rPr", "tblPr", "tcPr", "trPr", "sdtPr", "sectPr", "del", "moveFrom", "delText", "instrText", "Fallback"]);
const known = new WeakMap<Element, Counts>();

/** The tree never changes, only its parts are replaced, so what stayed the same is counted once. */
function countParagraph(paragraph: Element): Counts {
  const before = known.get(paragraph);
  if (before) return before;
  let text = "";
  let inside = NOTHING;
  const walk = (node: Node, raw: boolean) => {
    if (node.kind === "textValue") { if (raw) text += (node as { value: string }).value; return; }
    const element = node as Element;
    switch (element.localName) {
      case "p": inside = add(inside, countParagraph(element)); return;
      case "tab": case "br": case "cr": text += " "; return;
      case "noBreakHyphen": text += "-"; return;
      default: if (!SKIPPED.has(element.localName)) for (const child of element.children) walk(child, element.localName === "t");
    }
  };
  for (const child of paragraph.children) walk(child, false);
  const counts = add(countLine(text), inside);
  known.set(paragraph, counts);
  return counts;
}

export function countTree(root: Element): Counts {
  let sum = NOTHING;
  const walk = (node: Node) => {
    if (node.kind === "textValue") return;
    const element = node as Element;
    if (element.localName === "p") sum = add(sum, countParagraph(element));
    // The lines above notes are kept as notes themselves.
    else if (!SKIPPED.has(element.localName) && !/separator/i.test(attribute(element, "type") ?? "")) element.children.forEach(walk);
  };
  walk(root);
  return sum;
}

const STORIES = new Set(["document", "footnotes", "endnotes"]);

export function countDocument(editor: DocxEditorInstance): Counts {
  const roots = editor.surface?.session.storyParts().map((part) => part.root as Element) ?? [];
  return roots.filter((root) => STORIES.has(root.localName)).map(countTree).reduce(add, NOTHING);
}

type Surface = NonNullable<DocxEditorInstance["surface"]>;
interface Extent { end: number; deleted: { start: number; end: number }[] }
const extents = new WeakMap<object, Map<string, Extent>>();

/** How long every paragraph on the pages is, and what of it is deleted. */
function extentsOf(layout: ReturnType<Surface["layout"]>): Map<string, Extent> {
  const before = extents.get(layout);
  if (before) return before;
  const found = new Map<string, Extent>();
  const walk = (value: unknown) => {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (!value || typeof value !== "object") return;
    const { kind, lines, rows, cells, fragments, blocks } = value as Record<string, unknown>;
    if (kind !== "paragraph") { [rows, cells, fragments, blocks].forEach(walk); return; }
    for (const { range, deletedRanges } of lines as { range: { paragraphId: string; end: number }; deletedRanges?: Extent["deleted"] }[]) {
      const entry = found.get(range.paragraphId) ?? { end: 0, deleted: [] };
      entry.end = Math.max(entry.end, range.end);
      entry.deleted.push(...(deletedRanges ?? []));
      found.set(range.paragraphId, entry);
    }
  };
  walk(layout.pages);
  extents.set(layout, found);
  return found;
}

/** Pictures and charts stand in the text as one character. */
const OBJECTS = /\uFFFC/g;

/** The selected paragraphs without what is deleted; null when they are not what the pages say. */
function withoutDeleted(surface: Surface, text: string): string[] | null {
  const { selection: { anchor, head }, cellSelection } = surface.state();
  if (cellSelection) return null;
  const ids = surface.session.paragraphIds();
  const [first, last] = [ids.indexOf(anchor.paragraphId), ids.indexOf(head.paragraphId)];
  if (first < 0 || last < 0) return null;
  const forward = first < last || (first === last && anchor.offset <= head.offset);
  const [from, to] = forward ? [anchor, head] : [head, anchor];
  const known = extentsOf(surface.layout());
  const parts: string[] = [];
  let at = 0;
  for (const id of ids.slice(Math.min(first, last), Math.max(first, last) + 1)) {
    const extent = known.get(id);
    if (!extent) return null;
    const start = id === from.paragraphId ? from.offset : 0;
    const end = id === to.paragraphId ? to.offset : extent.end;
    const part = text.slice(at, at + end - start);
    at += end - start + 1;
    if (id !== to.paragraphId && text[at - 1] !== "\n") return null;
    parts.push(drop(part, start, extent.deleted));
  }
  return at === text.length + 1 ? parts : null;
}

const drop = (text: string, start: number, deleted: Extent["deleted"]) =>
  deleted.length ? text.split("").filter((_, index) => !deleted.some((range) => index + start >= range.start && index + start < range.end)).join("") : text;

/** What is selected, or null for a caret. */
export function countSelection(editor: DocxEditorInstance): Counts | null {
  const { surface } = editor;
  if (!surface || editor.snapshot().selectionCollapsed) return null;
  const text = surface.selectedText();
  return withoutDeleted(surface, text)?.map((part) => countLine(part.replace(OBJECTS, ""))).reduce(add, NOTHING) ?? countText(text.replace(OBJECTS, ""));
}
