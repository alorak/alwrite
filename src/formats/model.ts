// The one document model between the file formats. Readers (doc, odt, docx)
// produce it and writers (docx, odt) consume it. Lengths are twips (1/20 pt),
// font sizes are half points and colours are RRGGBB, as in OOXML.

export interface CharProps {
  bold?: boolean;
  italic?: boolean;
  underline?: string; // OOXML value: single, double, dotted, …
  strike?: boolean;
  size?: number;
  font?: string;
  color?: string; // RRGGBB or "auto"
  background?: string;
  vertical?: "super" | "sub";
  caps?: boolean;
  smallCaps?: boolean;
  hidden?: boolean;
  outline?: boolean;
  shadow?: boolean;
  emboss?: boolean;
  imprint?: boolean;
}

export interface Border {
  style: string; // OOXML value: single, double, dashed, … or none
  size: number; // eighths of a point
  color: string;
}

export interface Borders {
  top?: Border;
  left?: Border;
  bottom?: Border;
  right?: Border;
  insideH?: Border;
  insideV?: Border;
}

export interface TabStop {
  position: number;
  align: "left" | "center" | "right" | "decimal";
  leader?: "dot" | "hyphen" | "underscore";
}

export interface ParaProps {
  align?: "left" | "center" | "right" | "justify";
  left?: number;
  right?: number;
  firstLine?: number; // negative: hanging
  before?: number;
  after?: number;
  line?: number; // 240ths of a line for "auto", otherwise twips
  lineRule?: "auto" | "exact" | "atLeast";
  keepNext?: boolean;
  keepLines?: boolean;
  pageBreakBefore?: boolean;
  contextualSpacing?: boolean;
  background?: string;
  borders?: Borders;
  tabs?: TabStop[];
  outline?: number; // 0 based heading level
  /** `list: 0` switches off a list that the style turned on. */
  list?: number;
  level?: number;
  /** Its lines have no numbers and are not counted. */
  unnumbered?: boolean;
  /** ODT only: the lines are counted from this number on. */
  countFrom?: number;
}

export interface Style {
  id: string;
  name: string;
  type: "paragraph" | "character";
  basedOn?: string;
  next?: string;
  isDefault?: boolean;
  char: CharProps;
  para: ParaProps;
}

export interface ListLevel {
  format: string; // OOXML value: decimal, bullet, lowerRoman, …
  text: string; // "%1." or the bullet
  start: number;
  left: number;
  hanging: number;
  font?: string;
}

export interface ListDef {
  id: number;
  levels: ListLevel[];
  /** Lists of one group look the same and go on counting where the last one stopped. */
  group?: string;
  /** …except at these levels, which start again with the given number. */
  starts?: Record<number, number>;
}

/** Where a floating object sits. Offsets are twips. */
export interface Float {
  x: number;
  y: number;
  fromX: "page" | "margin" | "column";
  fromY: "page" | "margin" | "paragraph";
  wrap: "square" | "topAndBottom" | "none";
  behind?: boolean;
}

export interface ImageData {
  bytes: Uint8Array;
  extension: string;
}

/** Who changed something, and when: local time without a zone, as "2026-01-31T09:30:00". */
export interface Revision { author: string; date?: string }

/** Tracked changes. What was added and then deleted again has both. */
export interface Tracked { inserted?: Revision; deleted?: Revision }

export interface Comment {
  id: number;
  author: string;
  initials?: string;
  date?: string;
  /** The comment that this one replies to. */
  parent?: number;
  resolved?: boolean;
  blocks: Block[];
}

/** A link and the marks of a comment are never tracked themselves; the text inside is. */
export type Inline = Tracked & (
  | { type: "text"; text: string; props: CharProps; style?: string }
  | { type: "tab"; props?: CharProps }
  | { type: "break"; kind: "line" | "page" | "column" }
  | { type: "image"; image: ImageData; width: number; height: number; alt?: string; float?: Float }
  | { type: "textbox"; width: number; height: number; blocks: Block[]; border?: string; background?: string; float?: Float }
  | { type: "link"; href: string; children: Inline[] }
  | { type: "field"; kind: "PAGE" | "NUMPAGES"; text: string; props: CharProps }
  | { type: "note"; kind: "footnote" | "endnote"; blocks: Block[] }
  | { type: "comment"; id: number; at: "start" | "end" });

/** `inserted` and `deleted` are about the end of the paragraph: without it, its text belongs to the next one. */
export interface Paragraph extends Tracked {
  type: "paragraph";
  style?: string;
  props: ParaProps;
  /** Formatting of the paragraph mark: the size of an empty line. */
  mark?: CharProps;
  children: Inline[];
}

/** Between the edge of a cell and its text. */
export type Margins = Partial<Record<Side, number>>;

export interface Cell {
  span: number;
  merge?: "start" | "continue"; // vertical
  width?: number;
  background?: string;
  borders?: Borders;
  align?: "top" | "center" | "bottom";
  /** Only what differs from the table. */
  margins?: Margins;
  blocks: Block[];
}

export interface Row extends Tracked {
  header?: boolean;
  height?: number;
  cells: Cell[];
}

export interface Table {
  type: "table";
  columns: number[];
  align?: "left" | "center" | "right";
  /** Where the left edge is, not the text in the first cell. */
  indent?: number;
  borders?: Borders;
  margins?: Margins;
  rows: Row[];
}

export type Block = Paragraph | Table;

export interface HeaderFooter {
  default?: Block[];
  first?: Block[];
  even?: Block[];
}

/** Numbers beside the lines: at every so many, counted from `first`. Without a `distance` it is up to the program. */
export interface LineNumbers { every: number; first: number; distance?: number; restart: "newPage" | "newSection" | "continuous" }

/** `gap` is from the edge of the page to the line, for every side that has one. */
export interface PageBorder { lines: Borders; gap: Partial<Record<Side, number>> }
export type Side = "top" | "left" | "bottom" | "right";
export const SIDES: Side[] = ["top", "left", "bottom", "right"];

export interface Section {
  start: "nextPage" | "continuous" | "evenPage" | "oddPage";
  width: number;
  height: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
  headerDistance: number;
  footerDistance: number;
  columns: number;
  columnGap: number;
  /** A line between the columns. */
  columnLine?: boolean;
  border?: PageBorder;
  lineNumbers?: LineNumbers;
  header: HeaderFooter;
  footer: HeaderFooter;
  blocks: Block[];
}

/** Content that a conversion could not carry over; shown to the user. */
export type Loss = "comments" | "changes" | "objects" | "equations" | "charts" | "images" | "formatting";

export interface DocModel {
  title?: string;
  author?: string;
  language?: string;
  defaults: CharProps;
  styles: Style[];
  lists: ListDef[];
  /** What kind of font a name stands for, to pick a similar one when it is not installed. */
  fontFamilies?: Record<string, "roman" | "swiss" | "modern" | "script" | "decorative">;
  sections: Section[];
  comments?: Comment[];
  /** Whether further changes are to be tracked. */
  tracking?: boolean;
  losses: Set<Loss>;
}

export const A4: Omit<Section, "header" | "footer" | "blocks"> = {
  start: "nextPage", width: 11906, height: 16838, top: 1417, bottom: 1417, left: 1417, right: 1417,
  headerDistance: 708, footerDistance: 708, columns: 1, columnGap: 708,
};

/** Between the text and the numbers beside its lines, where the file does not say it. */
export const AUTO_DISTANCE = 360;

export const emptySection = (): Section => ({ ...A4, header: {}, footer: {}, blocks: [] });

export const paragraph = (text = "", props: ParaProps = {}): Paragraph =>
  ({ type: "paragraph", props, children: text ? [{ type: "text", text, props: {} }] : [] });

export const sameRevision = (a: Revision | undefined, b: Revision | undefined) =>
  a === b || (!!a && !!b && a.author === b.author && a.date === b.date);

/** A date from a file as local time. Word writes local time and calls it UTC; everyone else means it. */
export function localTime(value: string | undefined, zoneCounts = true): string | undefined {
  const match = /^(\d{4}-(?!00)\d\d-(?!00)\d\dT\d\d:\d\d)(:\d\d)?(?:\.\d+)?(Z|[+-]\d\d:?\d\d)?$/.exec(value ?? "");
  if (!match) return undefined;
  if (match[3] && zoneCounts) {
    const date = new Date(value!);
    if (Number.isNaN(date.getTime())) return undefined;
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
  }
  return match[1]! + (match[2] ?? ":00");
}

/** An error with a message key that the interface translates. */
export class FormatError extends Error {
  constructor(readonly code: "password" | "wrong-password" | "encryption" | "damaged" | "rtf" | "unknown" | "too-large", detail = "") {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "FormatError";
  }
}

export function plainText(blocks: Block[]): string {
  const inline = (item: Inline): string => {
    switch (item.type) {
      case "text": case "field": return item.text;
      case "tab": return "\t";
      case "break": return "\n";
      case "link": return item.children.map(inline).join("");
      case "textbox": return plainText(item.blocks);
      default: return "";
    }
  };
  return blocks.map((block) => block.type === "paragraph"
    ? block.children.map(inline).join("")
    : block.rows.map((row) => row.cells.map((cell) => plainText(cell.blocks)).join("\t")).join("\n")).join("\n");
}

/** Gives the table the margins that most cells have, so that only the others need their own. */
export function shareMargins(table: Table) {
  const cells = table.rows.flatMap((row) => row.cells);
  const key = (margins?: Margins) => SIDES.map((side) => margins?.[side] ?? 0).join();
  const counts = new Map<string, number>();
  for (const { margins } of cells) counts.set(key(margins), (counts.get(key(margins)) ?? 0) + 1);
  const [common] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [];
  if (common === undefined) return;
  const values = common.split(",").map(Number);
  table.margins = Object.fromEntries(SIDES.map((side, i) => [side, values[i]]));
  for (const cell of cells) {
    if (key(cell.margins) === common) delete cell.margins;
    else cell.margins = Object.fromEntries(SIDES.map((side) => [side, cell.margins?.[side] ?? 0]).filter(([side, size]) => size !== table.margins![side as Side]));
  }
}
