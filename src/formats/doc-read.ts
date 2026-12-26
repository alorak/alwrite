// Word 97–2003 binary documents [MS-DOC] to the document model.

import { Reader } from "./bytes";
import { isOldWord, readOldDoc } from "./doc-old";
import type { Streams } from "./ole";
import { find, firstImage, records, shapeProperties } from "./escher";
import {
  A4, FormatError, emptySection, type Block, type Border, type Borders, type Cell, type CharProps, type Comment, type DocModel,
  type Float, type ImageData, type Inline, type ListDef, type ListLevel, type Paragraph, type ParaProps, type Revision, type Row,
  type Section, type Style, type Table, type Tracked, type LineNumbers, type Margins, SIDES, shareMargins,
} from "./model";

// Pairs of offset and size in the file information block.
const enum Fc {
  Stshf = 1, FootnoteRef = 2, FootnoteText = 3, CommentRef = 4, CommentText = 5, Sections = 6, Headers = 11, CharPages = 12, ParaPages = 13, Fonts = 15,
  Properties = 31, Clx = 33, CommentAuthors = 36, CommentRanges = 37, CommentStarts = 42, CommentEnds = 43, Shapes = 40, HeaderShapes = 41, EndnoteRef = 46, EndnoteText = 47, Drawings = 50, Authors = 51, TextBoxes = 56,
  HeaderTextBoxes = 58, Lists = 73, ListOverrides = 74, CommentDetails = 112,
}

const CP1252 = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";
const COLORS = ["auto", "000000", "0000FF", "00FFFF", "00FF00", "FF00FF", "FF0000", "FFFF00", "FFFFFF",
  "000080", "008080", "008000", "800080", "800000", "808000", "808080", "C0C0C0"];
const UNDERLINES: Record<number, string> = { 1: "single", 2: "words", 3: "double", 4: "dotted", 6: "thick", 7: "dash",
  9: "dotDash", 10: "dotDotDash", 11: "wave", 20: "dottedHeavy", 23: "dashedHeavy", 25: "dashDotHeavy",
  26: "dashDotDotHeavy", 27: "wavyHeavy", 39: "dashLong", 43: "wavyDouble", 55: "dashLongHeavy" };
const NUMBERS: Record<number, string> = { 0: "decimal", 1: "upperRoman", 2: "lowerRoman", 3: "upperLetter", 4: "lowerLetter",
  5: "ordinal", 6: "cardinalText", 7: "ordinalText", 22: "decimalZero", 23: "bullet", 255: "none" };
const LINES: Record<number, string> = { 1: "single", 2: "thick", 3: "double", 5: "single", 6: "dotted", 7: "dashed", 8: "dotDash",
  9: "dotDotDash", 10: "triple", 20: "wave", 21: "doubleWave", 22: "dashSmallGap", 23: "dashDotStroked", 24: "threeDEmboss",
  25: "threeDEngrave", 26: "outset", 27: "inset" };
const FAMILIES = [undefined, "roman", "swiss", "modern", "script", "decorative"] as const;
const JUSTIFY = ["left", "center", "right", "justify", "justify", "justify"] as const;

/** What Word has in the "Table Normal" style, left and right in a cell. */
const DEFAULT_GAP = 108;

type Sprm = { op: number; at: number; size: number };

/** Property changes; `at` and `size` describe the operand. */
function* sprms(data: Reader, from: number, size: number): Generator<Sprm> {
  let at = from;
  const end = Math.min(from + size, data.length);
  while (at + 2 <= end) {
    const op = data.u16(at);
    at += 2;
    let length = [1, 1, 2, 4, 2, 2, -1, 3][op >> 13]!;
    if (length < 0) {
      if (op === 0xd608) {
        if (at + 2 > end) return;
        length = data.u16(at) - 1;
        at += 2;
      } else {
        if (at + 1 > end) return;
        length = data.u8(at);
        at += 1;
        // The tab list of a paragraph may be too long for its size byte.
        if (op === 0xc615 && length === 255) {
          const removed = data.u8(at);
          length = 2 + 4 * removed + 3 * data.u8(at + 1 + 4 * removed);
        }
      }
    }
    if (length < 0 || at + length > end) return;
    yield { op, at, size: length };
    at += length;
  }
}

interface CharState extends CharProps {
  style?: number;
  special?: boolean;
  picture?: number;
  symbol?: { font: number; char: number };
  inserted?: boolean;
  deleted?: boolean;
  /** Index of the author and packed date of either change. */
  insertedBy?: number;
  insertedAt?: number;
  deletedBy?: number;
  deletedAt?: number;
  formData?: boolean;
}

interface TableRow {
  edges: number[];
  cells: { merge: number; vertical: number; align: number; borders: Borders; background?: string }[];
  borders?: Borders;
  header?: boolean;
  height?: number;
  align?: "left" | "center" | "right";
  /** Half the space between two cells: the margin left and right, unless `margins` says otherwise. */
  gap?: number;
  margins?: Margins;
  /** Margins that single cells have of their own. */
  own?: Margins[];
}

interface ParaState extends ParaProps {
  style: number;
  inTable?: boolean;
  rowEnd?: boolean;
  depth?: number;
  innerCell?: boolean;
  innerRowEnd?: boolean;
  row?: TableRow;
}

/** A paragraph while the tables are still being put together. */
interface Item { state: ParaState; block: Paragraph; cellEnd: boolean }

interface Piece { start: number; end: number; fc: number; wide: boolean; prm: number }
interface Run { from: number; to: number; at: number; size: number }
interface RawStyle { name: string; sti: number; kind: number; base: number; next: number; para?: [number, number]; char?: [number, number] }

/** A date in 32 bits [MS-DOC 2.9.70]: local time, without seconds. */
function packedDate(value: number | undefined): string | undefined {
  if (!value) return undefined;
  const [minute, hour, day, month, year] = [value & 63, (value >> 6) & 31, (value >> 11) & 31, (value >> 16) & 15, 1900 + ((value >> 20) & 511)];
  if (minute > 59 || hour > 23 || !day || !month || month > 12) return undefined;
  const two = (part: number) => String(part).padStart(2, "0");
  return `${year}-${two(month)}-${two(day)}T${two(hour)}:${two(minute)}:00`;
}

const colorRef = (data: Reader, at: number) => data.u8(at + 3) === 0xff ? "auto"
  : [0, 1, 2].map((i) => data.u8(at + i).toString(16).padStart(2, "0")).join("").toUpperCase();

export function readDoc(streams: Streams): DocModel {
  const main = streams.get("WordDocument")?.();
  if (!main) throw new FormatError("unknown", "no Word stream");
  const reader = new Reader(main);
  return isOldWord(reader.u16(0)) ? readOldDoc(reader) : new DocReader(reader, streams).read();
}

class DocReader {
  private readonly table: Reader;
  private readonly data: Reader;
  private readonly pieces: Piece[] = [];
  private readonly prcs: [number, number][] = [];
  private charRuns: Run[] = [];
  private paraRuns: Run[] = [];
  private text = "";
  private readonly fonts: string[] = [];
  private readonly families: NonNullable<DocModel["fontFamilies"]> = {};
  private readonly rawStyles: (RawStyle | undefined)[] = [];
  private readonly styleChar = new Map<number, CharState>();
  private readonly stylePara = new Map<number, ParaState>();
  private readonly blips: (ImageData | null)[] = [];
  private readonly shapes = new Map<number, Map<number, number>>();
  private readonly lists: ListDef[] = [];
  private readonly losses: DocModel["losses"] = new Set();
  private readonly counts: { main: number; footnotes: number; headers: number; comments: number; endnotes: number; boxes: number };

  constructor(private readonly doc: Reader, streams: Streams) {
    if (doc.u16(0) !== 0xa5ec) throw new FormatError("damaged", "signature");
    const flags = doc.u16(10);
    if (flags & 0x0100) throw new FormatError("encryption");
    const table = streams.get(flags & 0x0200 ? "1Table" : "0Table") ?? streams.get("1Table") ?? streams.get("0Table");
    if (!table) throw new FormatError("damaged", "no table stream");
    this.table = new Reader(table());
    this.data = new Reader(streams.get("Data")?.() ?? new Uint8Array());
    this.counts = {
      main: doc.u32(0x4c), footnotes: doc.u32(0x50), headers: doc.u32(0x54), comments: doc.u32(0x5c),
      endnotes: doc.u32(0x60), boxes: doc.u32(0x64),
    };
  }

  private fc(index: Fc): [at: number, size: number] {
    const at = 0x9a + 8 * index;
    // Shorter blocks of early versions simply end before the later entries.
    if (at + 8 > this.doc.length) return [0, 0];
    const size = this.doc.u32(at + 4);
    return [this.doc.u32(at), size > this.table.length ? 0 : size];
  }

  /** A table of character positions followed by one record for each range. */
  private plc(index: Fc, recordSize: number): { positions: number[]; records: number[] } {
    const [at, size] = this.fc(index);
    if (size < 4) return { positions: [], records: [] };
    const count = Math.floor((size - 4) / (4 + recordSize));
    return {
      positions: Array.from({ length: count + 1 }, (_, i) => this.table.u32(at + 4 * i)),
      records: Array.from({ length: count }, (_, i) => at + 4 * (count + 1) + recordSize * i),
    };
  }

  /** Parts that only add detail must never stop a document from opening. */
  private optional(read: () => void, loss?: "images" | "formatting") {
    try { read(); } catch (error) {
      if (error instanceof RangeError || error instanceof FormatError || error instanceof TypeError) {
        if (loss) this.losses.add(loss);
      } else throw error;
    }
  }

  read(): DocModel {
    this.readPieces();
    this.optional(() => { this.charRuns = this.readRuns(Fc.CharPages, false); }, "formatting");
    this.optional(() => { this.paraRuns = this.readRuns(Fc.ParaPages, true); }, "formatting");
    this.optional(() => this.readFonts());
    this.optional(() => this.readStyles(), "formatting");
    this.optional(() => this.readLists(), "formatting");
    this.optional(() => this.readDrawings(), "images");
    this.optional(() => this.readAuthors());
    this.optional(() => this.readComments());
    if (this.counts.comments && !this.comments.length) this.losses.add("comments");
    const sections = this.readSections();
    this.optional(() => this.readHeaders(sections));
    return {
      defaults: this.stateToChar(this.styleCharacters(-1)),
      styles: this.exportStyles(),
      lists: this.lists,
      fontFamilies: this.families,
      sections,
      comments: this.comments,
      tracking: this.tracking,
      losses: this.losses,
    };
  }

  // ---- Text ----------------------------------------------------------------

  private readPieces() {
    const [start, size] = this.fc(Fc.Clx);
    let at = start;
    const end = start + size;
    while (at < end && this.table.u8(at) === 1) {
      const length = this.table.u16(at + 1);
      this.prcs.push([at + 3, length]);
      at += 3 + length;
    }
    if (at >= end || this.table.u8(at) !== 2) throw new FormatError("damaged", "piece table");
    const count = (this.table.u32(at + 1) - 4) / 12;
    at += 5;
    const parts: string[] = [];
    for (let i = 0; i < count; i++) {
      const from = this.table.u32(at + 4 * i);
      const to = this.table.u32(at + 4 * (i + 1));
      const record = at + 4 * (count + 1) + 8 * i;
      const raw = this.table.u32(record + 2);
      const wide = !(raw & 0x40000000);
      const fc = wide ? raw : (raw & 0x3fffffff) >>> 1;
      if (to <= from) continue;
      this.pieces.push({ start: from, end: to, fc, wide, prm: this.table.u16(record + 6) });
      if (wide) {
        parts.push(new TextDecoder("utf-16le").decode(this.doc.slice(fc, 2 * (to - from))).padEnd(to - from, "\ufffd"));
      } else {
        let text = "";
        for (const byte of this.doc.slice(fc, to - from)) {
          text += byte >= 0x80 && byte < 0xa0 ? CP1252[byte - 0x80] : String.fromCharCode(byte);
        }
        parts.push(text);
      }
    }
    this.text = parts.join("");
  }

  private pieceAt(cp: number): Piece | undefined {
    let low = 0;
    let high = this.pieces.length - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const piece = this.pieces[middle]!;
      if (cp < piece.start) high = middle - 1;
      else if (cp >= piece.end) low = middle + 1;
      else return piece;
    }
    return undefined;
  }

  /** Formatting is stored for file offsets, in pages of 512 bytes. */
  private readRuns(index: Fc, paragraphs: boolean): Run[] {
    const runs: Run[] = [];
    for (const record of this.plc(index, 4).records) {
      const page = (this.table.u32(record) & 0x3fffff) * 512;
      const count = this.doc.u8(page + 511);
      for (let i = 0; i < count; i++) {
        const from = this.doc.u32(page + 4 * i);
        const to = this.doc.u32(page + 4 * (i + 1));
        const offset = this.doc.u8(page + 4 * (count + 1) + (paragraphs ? 13 : 1) * i) * 2;
        let at = page + offset;
        let size = 0;
        if (offset) {
          size = this.doc.u8(at++);
          if (paragraphs) size = size ? 2 * size - 1 : 2 * this.doc.u8(at++);
        }
        runs.push({ from, to, at, size });
      }
    }
    return runs.sort((a, b) => a.from - b.from);
  }

  private static runAt(runs: Run[], fc: number): Run | undefined {
    let low = 0;
    let high = runs.length - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const run = runs[middle]!;
      if (fc < run.from) high = middle - 1;
      else if (fc >= run.to) low = middle + 1;
      else return run;
    }
    return undefined;
  }

  private readonly prmCache = new Map<number, [Reader, number, number] | null>();

  /** Changes that were saved with a piece instead of the formatting pages. */
  private pieceChanges(prm: number): [Reader, number, number] | null {
    if (!prm) return null;
    let change = this.prmCache.get(prm);
    if (change === undefined) {
      change = null;
      if (prm & 1) {
        const prc = this.prcs[prm >> 1];
        if (prc) change = [this.table, prc[0], prc[1]];
      } else {
        // One change squeezed into 16 bits; only the ones that matter here.
        const op = ({ 0x05: 0x2403, 0x07: 0x2405, 0x08: 0x2406, 0x09: 0x2407, 0x0c: 0x260a, 0x4b: 0x085a, 0x53: 0x2a0c,
          0x55: 0x0835, 0x56: 0x0836, 0x57: 0x0837, 0x5a: 0x083a, 0x5b: 0x083b, 0x5c: 0x083c, 0x5e: 0x2a3e, 0x62: 0x2a42,
          0x68: 0x2a48 } as Record<number, number>)[(prm >> 1) & 0x7f];
        if (op) change = [new Reader(new Uint8Array([op & 255, op >> 8, prm >> 8])), 0, 3];
      }
      this.prmCache.set(prm, change);
    }
    return change;
  }

  // ---- Comments and changes ------------------------------------------------

  private readonly authors: string[] = [];
  private readonly comments: Comment[] = [];
  private tracking = false;
  /** What of the comments stands in front of a character. */
  private readonly marks = new Map<number, Inline[]>();

  private readAuthors() {
    const [properties, length] = this.fc(Fc.Properties);
    if (length > 6) this.tracking = (this.table.u8(properties + 5) & 0x80) !== 0;
    const [at, size] = this.fc(Fc.Authors);
    if (size < 6 || this.table.u16(at) !== 0xffff) return;
    const extra = this.table.u16(at + 4);
    let next = at + 6;
    for (let i = this.table.u16(at + 2); i > 0 && next + 2 <= at + size; i--) {
      const count = this.table.u16(next);
      this.authors.push(this.table.utf16(next + 2, count));
      next += 2 + 2 * count + extra;
    }
  }

  private revision(author: number | undefined, date: number | undefined): Revision {
    return { author: this.authors[author ?? 0] ?? "", date: packedDate(date) };
  }

  private tracked(state: CharState): Tracked {
    return {
      ...(state.inserted ? { inserted: this.revision(state.insertedBy, state.insertedAt) } : {}),
      ...(state.deleted ? { deleted: this.revision(state.deletedBy, state.deletedAt) } : {}),
    };
  }

  private readComments() {
    const { positions, records: found } = this.plc(Fc.CommentRef, 30);
    if (!found.length) return;
    const names: string[] = [];
    const [owners, ownersSize] = this.fc(Fc.CommentAuthors);
    for (let at = owners; at + 2 <= owners + ownersSize;) {
      const count = this.table.u16(at);
      names.push(this.table.utf16(at + 2, count));
      at += 2 + 2 * count;
    }
    // The commented text is a bookmark that a number leads to.
    const ranges = new Map<number, [number, number]>();
    this.optional(() => {
      const [at, size] = this.fc(Fc.CommentRanges);
      const starts = this.plc(Fc.CommentStarts, 4);
      const ends = this.plc(Fc.CommentEnds, 0);
      const count = size >= 6 ? Math.min(this.table.u16(at + 2), starts.records.length) : 0;
      for (let i = 0; i < count; i++) {
        const tag = this.table.s32(at + 6 + 12 * i + 4); // Every entry has an empty name and ten more bytes.
        ranges.set(tag, [starts.positions[i]!, ends.positions[this.table.u16(starts.records[i]!)] ?? -1]);
      }
    });
    const base = this.counts.main + this.counts.footnotes + this.counts.headers;
    const [texts, textsSize] = this.fc(Fc.CommentText);
    const [details, detailsSize] = this.fc(Fc.CommentDetails);
    const put = (cp: number, item: Inline) => this.marks.set(cp, [...this.marks.get(cp) ?? [], item]);
    found.forEach((record, i) => {
      if (4 * i + 8 > textsSize) return;
      const comment: Comment = {
        id: i, author: names[this.table.u16(record + 20)] ?? "", initials: this.table.utf16(record + 2, Math.min(9, this.table.u16(record))) || undefined,
        blocks: this.story(base + this.table.u32(texts + 4 * i), base + this.table.u32(texts + 4 * i + 4)),
      };
      const detail = details + 18 * i;
      if (18 * i + 18 <= detailsSize) {
        comment.date = packedDate(this.table.u32(detail));
        const parent = i + this.table.s32(detail + 10);
        if (this.table.u32(detail + 6) > 0 && parent !== i && found[parent] !== undefined) comment.parent = parent;
      }
      this.comments.push(comment);
      const reference = positions[i]!;
      const [from, to] = ranges.get(this.table.s32(record + 26)) ?? [reference, reference];
      put(from >= 0 && from <= reference && to >= from ? from : reference, { type: "comment", id: i, at: "start" });
      put(reference, { type: "comment", id: i, at: "end" });
    });
  }

  // ---- Styles, fonts and lists -----------------------------------------------

  private readFonts() {
    const [at, size] = this.fc(Fc.Fonts);
    if (!size) return;
    const count = this.table.u16(at);
    let next = at + 4;
    for (let i = 0; i < count && next < at + size; i++) {
      const length = this.table.u8(next);
      const name = this.table.utf16(next + 40, Math.max(0, (length + 1 - 40) >> 1));
      const font = name.split("\0")[0]!;
      this.fonts.push(font);
      const family = FAMILIES[(this.table.u8(next + 1) >> 4) & 7];
      if (family && font) this.families[font] = family;
      next += length + 1;
    }
  }

  private defaultFont = 0;

  private readStyles() {
    const [start, size] = this.fc(Fc.Stshf);
    if (!size) return;
    const head = this.table.u16(start);
    const count = this.table.u16(start + 2);
    const base = this.table.u16(start + 4);
    this.defaultFont = this.table.u16(start + 14);
    let at = start + 2 + head;
    for (let i = 0; i < count && at + 2 <= start + size; i++) {
      const length = this.table.u16(at);
      const from = at + 2;
      at = from + length;
      if (!length) { this.rawStyles.push(undefined); continue; }
      const kind = this.table.u16(from + 2) & 15;
      const style: RawStyle = {
        name: "", sti: this.table.u16(from) & 0xfff, kind, base: this.table.u16(from + 2) >> 4,
        next: this.table.u16(from + 4) >> 4,
      };
      const nameLength = this.table.u16(from + base);
      style.name = this.table.utf16(from + base + 2, nameLength);
      let upx = from + base + 2 + 2 * nameLength + 2;
      const take = (): [number, number] | undefined => {
        upx += (upx - from) & 1;
        if (upx + 2 > at) return undefined;
        const bytes = this.table.u16(upx);
        const found: [number, number] = [upx + 2, bytes];
        upx += 2 + bytes;
        return found;
      };
      if (kind === 1) {
        const para = take();
        if (para && para[1] >= 2) style.para = [para[0] + 2, para[1] - 2];
        style.char = take();
      } else if (kind === 2) {
        style.char = take();
      }
      this.rawStyles.push(style);
    }
  }

  /** Character formatting of a style including the ones it is based on. */
  private styleCharacters(index: number, depth = 0): CharState {
    const known = this.styleChar.get(index);
    if (known) return known;
    const raw = this.rawStyles[index];
    const own: CharState = raw && raw.base !== 0xfff && depth < 20
      ? { ...this.styleCharacters(raw.base, depth + 1) }
      : { font: this.fonts[this.defaultFont] ?? "Times New Roman", size: 20 };
    if (raw?.char) this.optional(() => this.applyChar(own, own, this.table, raw.char![0], raw.char![1]));
    this.styleChar.set(index, own);
    return own;
  }

  private styleParagraph(index: number, depth = 0): ParaState {
    const known = this.stylePara.get(index);
    if (known) return known;
    const raw = this.rawStyles[index];
    const own: ParaState = raw && raw.base !== 0xfff && depth < 20
      ? { ...this.styleParagraph(raw.base, depth + 1), style: index } : { style: index };
    if (raw?.para) this.optional(() => this.applyPara(own, this.table, raw.para![0], raw.para![1]));
    this.stylePara.set(index, own);
    return own;
  }

  private styleId(index: number): string | undefined {
    const raw = this.rawStyles[index];
    if (!raw) return undefined;
    if (raw.sti === 0) return "Normal";
    if (raw.sti >= 1 && raw.sti <= 9) return `Heading${raw.sti}`;
    if (raw.sti === 62) return "Title";
    if (raw.sti === 74) return "Subtitle";
    return `s${index}`;
  }

  private exportStyles(): Style[] {
    const styles: Style[] = [];
    this.rawStyles.forEach((raw, index) => {
      if (!raw || (raw.kind !== 1 && raw.kind !== 2) || raw.sti === 65) return;
      const base = raw.base !== 0xfff && this.rawStyles[raw.base]?.sti !== 65 ? raw.base : -1;
      const para = this.styleParagraph(index);
      const heading = raw.sti >= 1 && raw.sti <= 9;
      const builtIn: Record<number, string> = { 0: "Normal", 62: "Title", 74: "Subtitle", 31: "header", 32: "footer" };
      styles.push({
        id: this.styleId(index)!,
        name: heading ? `heading ${raw.sti}` : builtIn[raw.sti] ?? raw.name.split(",")[0]! ?? `Style ${index}`,
        type: raw.kind === 1 ? "paragraph" : "character",
        basedOn: base >= 0 ? this.styleId(base) : undefined,
        next: raw.kind === 1 && raw.next !== index ? this.styleId(raw.next) : undefined,
        isDefault: raw.sti === 0 || undefined,
        char: difference(this.stateToChar(this.styleCharacters(index)), this.stateToChar(this.styleCharacters(base))),
        para: raw.kind === 1 ? {
          ...difference(this.stateToPara(para), base >= 0 ? this.stateToPara(this.styleParagraph(base)) : {}),
          ...(heading ? { outline: raw.sti - 1 } : {}),
        } : {},
      });
    });
    return styles;
  }

  private readLists() {
    const [at, size] = this.fc(Fc.Lists);
    const [overrides, overrideSize] = this.fc(Fc.ListOverrides);
    if (!size || !overrideSize) return;
    const definitions = new Map<number, ListLevel[]>();
    const count = this.table.u16(at);
    let next = at + size;
    for (let i = 0; i < count; i++) {
      const record = at + 2 + 28 * i;
      const levels: ListLevel[] = [];
      const simple = this.table.u8(record + 26) & 1;
      for (let level = 0; level < (simple ? 1 : 9); level++) {
        const [parsed, end] = this.readLevel(next);
        levels.push(parsed);
        next = end;
      }
      definitions.set(this.table.s32(record), levels);
    }
    const total = this.table.u32(overrides);
    let detail = overrides + 4 + 16 * total;
    for (let i = 0; i < total; i++) {
      const record = overrides + 4 + 16 * i;
      const levels = (definitions.get(this.table.s32(record)) ?? []).map((level) => ({ ...level }));
      const list: ListDef = { id: i + 1, levels, group: String(this.table.s32(record)) };
      this.lists.push(list);
      const changes = this.table.u8(record + 12);
      if (detail + 4 > overrides + overrideSize) continue;
      detail += 4;
      for (let k = 0; k < changes; k++) {
        const start = this.table.s32(detail);
        const flags = this.table.u32(detail + 4);
        detail += 8;
        const level = flags & 15;
        if (flags & 32) {
          const [parsed, end] = this.readLevel(detail);
          levels[level] = parsed;
          delete list.group; // Has its own look, so it counts on its own as well.
          detail = end;
        } else if (flags & 16) {
          (list.starts ??= {})[level] = start;
        }
      }
    }
  }

  private readLevel(at: number): [ListLevel, number] {
    const table = this.table;
    const format = NUMBERS[table.u8(at + 4)] ?? "decimal";
    const charSize = table.u8(at + 24);
    const paraSize = table.u8(at + 25);
    const para: ParaState = { style: -1 };
    this.applyPara(para, table, at + 28, paraSize);
    const char: CharState = {};
    this.applyChar(char, {}, table, at + 28 + paraSize, charSize);
    const text = at + 28 + paraSize + charSize;
    const length = table.u16(text);
    const template = table.utf16(text + 2, length).replace(/[\0-\x08]/g, (mark) => `%${mark.charCodeAt(0) + 1}`);
    return [{
      format, text: template, start: table.s32(at), left: para.left ?? 0, hanging: -(para.firstLine ?? 0),
      font: format === "bullet" ? char.font : undefined,
    }, text + 2 + 2 * length];
  }

  // ---- Property changes ----------------------------------------------------

  private applyChar(state: CharState, style: CharState, data: Reader, at: number, size: number) {
    for (const sprm of sprms(data, at, size)) {
      const byte = () => data.u8(sprm.at);
      const toggle = (key: "bold" | "italic" | "strike" | "smallCaps" | "caps" | "hidden" | "outline" | "shadow" | "emboss" | "imprint") => {
        const value = byte();
        state[key] = value === 0x80 ? style[key] : value === 0x81 ? !style[key] : value !== 0;
      };
      switch (sprm.op) {
        case 0x0835: toggle("bold"); break;
        case 0x0836: toggle("italic"); break;
        case 0x0837: case 0x2a53: toggle("strike"); break;
        case 0x0838: toggle("outline"); break;
        case 0x0839: toggle("shadow"); break;
        case 0x0854: toggle("imprint"); break;
        case 0x0858: toggle("emboss"); break;
        case 0x083a: toggle("smallCaps"); break;
        case 0x083b: toggle("caps"); break;
        case 0x083c: toggle("hidden"); break;
        case 0x2a3e: state.underline = byte() ? UNDERLINES[byte()] ?? "single" : undefined; break;
        case 0x2a42: state.color = COLORS[byte()] ?? "auto"; break;
        case 0x6870: state.color = colorRef(data, sprm.at); break;
        case 0x2a0c: state.background = byte() ? COLORS[byte()] : undefined; break;
        case 0xca71: if (sprm.size >= 10) state.background = this.shade(data, sprm.at); break;
        case 0x4a43: state.size = data.u16(sprm.at); break;
        case 0x2a48: state.vertical = byte() === 1 ? "super" : byte() === 2 ? "sub" : undefined; break;
        case 0x4a4f: state.font = this.fonts[data.u16(sprm.at)] ?? state.font; break;
        case 0x4a30: {
          state.style = data.u16(sprm.at);
          const { style: _, ...own } = this.styleCharacters(state.style);
          // Only what the character style adds, not its defaults.
          Object.assign(state, difference(own, this.styleCharacters(-1)));
          break;
        }
        case 0x0855: state.special = byte() !== 0; break;
        case 0x6a03: state.picture = data.u32(sprm.at); state.special = true; break;
        case 0x6a09: state.symbol = { font: data.u16(sprm.at), char: data.u16(sprm.at + 2) }; break;
        case 0x0800: state.deleted = byte() !== 0; break;
        case 0x0801: state.inserted = byte() !== 0; break;
        case 0x4804: state.insertedBy = data.u16(sprm.at); break;
        case 0x6805: state.insertedAt = data.u32(sprm.at); break;
        case 0x4863: state.deletedBy = data.u16(sprm.at); break;
        case 0x6864: state.deletedAt = data.u32(sprm.at); break;
        case 0x0806: state.formData = byte() !== 0; break;
      }
    }
  }

  private shade(data: Reader, at: number): string | undefined {
    const pattern = data.u16(at + 8);
    const color = colorRef(data, at + (pattern === 1 ? 0 : 4));
    return color === "auto" ? undefined : color;
  }

  /** Shading of early versions: palette numbers for both colours and a pattern. */
  private shade80(value: number): string | undefined {
    if (value === 0xffff) return undefined;
    const pattern = value >> 10;
    const color = COLORS[pattern === 1 ? value & 31 : (value >> 5) & 31];
    // Patterns 2 to 13 mix the two colours: 5 % to 90 % black on white.
    const percent = [0, 100, 5, 10, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90][pattern] ?? 0;
    if (percent > 0 && percent < 100 && color === "auto") {
      const grey = Math.round(255 * (1 - percent / 100)).toString(16).padStart(2, "0").toUpperCase();
      return grey + grey + grey;
    }
    return color === "auto" ? (pattern === 1 ? "000000" : undefined) : color;
  }

  private border80(data: Reader, at: number): Border | undefined {
    if (data.u32(at) === 0xffffffff) return undefined;
    const type = data.u8(at + 1);
    return { style: type ? LINES[type] ?? "single" : "none", size: data.u8(at), color: COLORS[data.u8(at + 2)] ?? "auto" };
  }

  private border(data: Reader, at: number): Border | undefined {
    const type = data.u8(at + 5);
    if (type === 0xff) return undefined;
    return { style: type ? LINES[type] ?? "single" : "none", size: data.u8(at + 4), color: colorRef(data, at) };
  }

  private applyPara(state: ParaState, data: Reader, at: number, size: number) {
    const edge = (side: keyof Borders, border: Border | undefined) => {
      state.borders = { ...state.borders, [side]: border };
    };
    const row = () => (state.row ??= { edges: [], cells: [] });
    for (const sprm of sprms(data, at, size)) {
      const byte = () => data.u8(sprm.at);
      switch (sprm.op) {
        // Long lists of changes, as wide table rows have them, stand in the data stream.
        case 0x6645: case 0x6646: case 0x646b: {
          const at = data.u32(sprm.at);
          if (data !== this.data) this.applyPara(state, this.data, at + 2, this.data.u16(at));
          break;
        }
        case 0x4600: state.style = data.u16(sprm.at); break;
        case 0x2403: case 0x2461: state.align = JUSTIFY[byte()] ?? "left"; break;
        case 0x2405: state.keepLines = byte() !== 0; break;
        case 0x2406: state.keepNext = byte() !== 0; break;
        case 0x2407: state.pageBreakBefore = byte() !== 0; break;
        case 0x240c: state.unnumbered = byte() !== 0; break;
        case 0x246d: state.contextualSpacing = byte() !== 0; break;
        case 0x260a: state.level = byte(); break;
        case 0x460b: { const list = data.u16(sprm.at); state.list = list >= 2047 ? 0 : list; break; }
        case 0x840e: case 0x845d: state.right = data.s16(sprm.at); break;
        case 0x840f: case 0x845e: state.left = data.s16(sprm.at); break;
        case 0x8411: case 0x8460: state.firstLine = data.s16(sprm.at); break;
        case 0x6412: {
          const line = data.s16(sprm.at);
          state.lineRule = data.s16(sprm.at + 2) ? "auto" : line < 0 ? "exact" : "atLeast";
          state.line = Math.abs(line) || undefined;
          break;
        }
        case 0xa413: state.before = data.u16(sprm.at); break;
        case 0xa414: state.after = data.u16(sprm.at); break;
        case 0x245b: if (byte()) state.before = 280; break;
        case 0x245c: if (byte()) state.after = 280; break;
        case 0x2640: state.outline = byte() < 9 ? byte() : undefined; break;
        case 0x442d: state.background = this.shade80(data.u16(sprm.at)); break;
        case 0xc64d: if (sprm.size >= 10) state.background = this.shade(data, sprm.at); break;
        case 0x6424: edge("top", this.border80(data, sprm.at)); break;
        case 0x6425: edge("left", this.border80(data, sprm.at)); break;
        case 0x6426: edge("bottom", this.border80(data, sprm.at)); break;
        case 0x6427: edge("right", this.border80(data, sprm.at)); break;
        case 0xc64e: edge("top", this.border(data, sprm.at)); break;
        case 0xc64f: edge("left", this.border(data, sprm.at)); break;
        case 0xc650: edge("bottom", this.border(data, sprm.at)); break;
        case 0xc651: edge("right", this.border(data, sprm.at)); break;
        case 0xc60d: case 0xc615: this.tabStops(state, data, sprm); break;
        case 0x2416: state.inTable = byte() !== 0; break;
        case 0x2417: state.rowEnd = byte() !== 0; break;
        case 0x6649: state.depth = data.s32(sprm.at); break;
        case 0x244b: state.innerCell = byte() !== 0; break;
        case 0x244c: state.innerRowEnd = byte() !== 0; break;
        case 0x5400: case 0x548a: row().align = (["left", "center", "right"] as const)[data.u16(sprm.at)]; break;
        case 0x3404: row().header = byte() !== 0; break;
        case 0x9602: row().gap = data.u16(sprm.at); break;
        case 0xd634: row().margins = { ...row().margins, ...this.margins(data, sprm) }; break;
        case 0xd632: {
          const own = (row().own ??= []);
          for (let i = byte(); i < Math.min(data.u8(sprm.at + 1), 64); i++) own[i] = { ...own[i], ...this.margins(data, sprm) };
          break;
        }
        case 0x9407: row().height = Math.abs(data.s16(sprm.at)) || undefined; break;
        case 0xd608: this.tableCells(row(), data, sprm); break;
        case 0xd605: row().borders = this.sides(sprm, 4, (at) => this.border80(data, at)); break;
        case 0xd613: row().borders = this.sides(sprm, 8, (at) => this.border(data, at)); break;
        case 0xd609:
          for (let i = 0; 2 * i + 2 <= sprm.size; i++) {
            const cell = row().cells[i];
            if (cell) cell.background ??= this.shade80(data.u16(sprm.at + 2 * i));
          }
          break;
        case 0xd612: case 0xd616: case 0xd60c: {
          const first = sprm.op === 0xd612 ? 0 : sprm.op === 0xd616 ? 22 : 44;
          for (let i = 0; 10 * i + 10 <= sprm.size; i++) {
            const cell = row().cells[first + i];
            if (cell) cell.background = this.shade(data, sprm.at + 10 * i);
          }
          break;
        }
        case 0xd62f: case 0xd620: {
          const border = sprm.op === 0xd62f ? this.border(data, sprm.at + 3) : this.border80(data, sprm.at + 3);
          for (let i = byte(); i < Math.min(data.u8(sprm.at + 1), row().cells.length); i++) {
            const sides = data.u8(sprm.at + 2);
            const cell = row().cells[i]!;
            (["top", "left", "bottom", "right"] as const).forEach((side, bit) => {
              if (sides & (1 << bit)) cell.borders = { ...cell.borders, [side]: border };
            });
          }
          break;
        }
        case 0xd62b: { const cell = row().cells[byte()]; if (cell) cell.vertical = data.u8(sprm.at + 1); break; }
        case 0xd62c:
          for (let i = byte(); i < Math.min(data.u8(sprm.at + 1), row().cells.length); i++) {
            row().cells[i]!.align = data.u8(sprm.at + 2);
          }
          break;
      }
    }
  }

  private margins(data: Reader, sprm: Sprm): Margins {
    const [sides, unit, size] = [data.u8(sprm.at + 2), data.u8(sprm.at + 3), data.u16(sprm.at + 4)];
    if (unit !== 0 && unit !== 3) return {};
    return Object.fromEntries(SIDES.filter((_, bit) => sides & (1 << bit)).map((side) => [side, unit ? size : 0]));
  }

  private sides(sprm: Sprm, step: number, read: (at: number) => Border | undefined): Borders {
    const names = ["top", "left", "bottom", "right", "insideH", "insideV"] as const;
    return Object.fromEntries(names.slice(0, Math.floor(sprm.size / step)).map((name, i) => [name, read(sprm.at + step * i)]));
  }

  private tabStops(state: ParaState, data: Reader, sprm: Sprm) {
    const removed = data.u8(sprm.at);
    const tabs = new Map((state.tabs ?? []).map((tab) => [tab.position, tab]));
    for (let i = 0; i < removed; i++) tabs.delete(data.s16(sprm.at + 1 + 2 * i));
    const added = sprm.at + 1 + removed * (sprm.op === 0xc615 ? 4 : 2);
    const count = data.u8(added);
    for (let i = 0; i < count; i++) {
      const position = data.s16(added + 1 + 2 * i);
      const kind = data.u8(added + 1 + 2 * count + i);
      tabs.set(position, {
        position, align: (["left", "center", "right", "decimal"] as const)[kind & 7] ?? "left",
        leader: ([undefined, "dot", "hyphen", "underscore"] as const)[(kind >> 3) & 7],
      });
    }
    state.tabs = [...tabs.values()].sort((a, b) => a.position - b.position);
  }

  private tableCells(row: TableRow, data: Reader, sprm: Sprm) {
    const count = data.u8(sprm.at);
    row.edges = Array.from({ length: count + 1 }, (_, i) => data.s16(sprm.at + 1 + 2 * i));
    const first = sprm.at + 1 + 2 * (count + 1);
    // All zero: the cell has no border of its own and shows the one of the table.
    const own = (at: number) => data.u32(at) === 0 ? undefined : this.border80(data, at);
    row.cells = Array.from({ length: count }, (_, i) => {
      const at = first + 20 * i;
      // Trailing cells may be left out; they are plain ones.
      if (at + 20 > sprm.at + sprm.size) return { merge: 0, vertical: 0, align: 0, borders: {} };
      const flags = data.u16(at);
      return {
        merge: flags & 3, vertical: (flags >> 5) & 3, align: (flags >> 7) & 3,
        borders: { top: own(at + 4), left: own(at + 8), bottom: own(at + 12), right: own(at + 16) },
      };
    });
  }

  // ---- State to model ------------------------------------------------------

  private stateToChar({ style: _, special: _s, picture: _p, symbol: _y, formData: _e, inserted: _i, deleted: _d, insertedBy: _1, insertedAt: _2,
    deletedBy: _3, deletedAt: _4, ...props }: CharState): CharProps {
    return props;
  }

  private stateToPara(state: ParaState): ParaProps {
    const { style: _, inTable: _t, rowEnd: _r, depth: _d, innerCell: _i, innerRowEnd: _e, row: _w, ...props } = state;
    return props;
  }

  // ---- Content -------------------------------------------------------------

  /** The paragraphs of a range of characters, with the tables put together. */
  private story(from: number, to: number, header = false): Block[] {
    const paragraphs: Item[] = [];
    to = Math.min(to, this.text.length); // Damaged files point far behind the end.
    let start = from;
    const flow: FieldFlow = { stack: [] };
    while (start < to) {
      let end = start;
      // A form feed ends a section; anywhere else it is a page break inside the paragraph.
      while (end < to && this.text[end] !== "\r" && this.text[end] !== "\x07" && !(this.text[end] === "\x0c" && end === to - 1)) end++;
      const state = this.paragraphState(Math.min(end, to - 1));
      const block = this.paragraph(start, end, state, header, flow);
      // The end of a cell cannot be deleted by itself, but the one of a row stands for the row.
      const counts = this.text[end] === "\r" ? end + 1 < to : this.text[end] === "\x07" && (state.rowEnd || state.innerRowEnd);
      if (counts) Object.assign(block, this.tracked(this.charState(end, state.style)[0]));
      paragraphs.push({ state, block, cellEnd: this.text[end] === "\x07" });
      start = end + 1;
    }
    return this.assemble(paragraphs, 1);
  }

  private paragraphState(cp: number): ParaState {
    const piece = this.pieceAt(cp);
    if (!piece) return { style: 0 };
    const fc = piece.fc + (cp - piece.start) * (piece.wide ? 2 : 1);
    const run = DocReader.runAt(this.paraRuns, fc);
    const index = run && run.size >= 2 ? this.doc.u16(run.at) : 0;
    const state: ParaState = { ...this.styleParagraph(index), style: index };
    if (run && run.size > 2) this.optional(() => this.applyPara(state, this.doc, run.at + 2, run.size - 2), "formatting");
    const change = this.pieceChanges(piece.prm);
    if (change) this.optional(() => this.applyPara(state, ...change));
    return state;
  }

  private assemble(items: Item[], depth: number): Block[] {
    const blocks: Block[] = [];
    let table: { rows: { layout: TableRow; change: Tracked; cells: Block[][] }[] } | null = null;
    let cells: Block[][] = [];
    let cell: Item[] = [];
    const depthOf = (state: ParaState) => state.depth ?? (state.inTable ? 1 : 0);
    const finish = () => {
      // Text of a row without an end mark, as damaged files have it, stays as paragraphs.
      const rest = [...cells.flat(), ...(cell.length ? this.assemble(cell, depth + 1) : [])];
      if (table?.rows.length) blocks.push(this.buildTable(table.rows));
      blocks.push(...rest);
      table = null;
      cells = [];
      cell = [];
    };
    for (const item of items) {
      const { state } = item;
      if (depthOf(state) < depth) {
        if (table) finish();
        blocks.push(item.block);
        continue;
      }
      table ??= { rows: [] };
      const own = depthOf(state) === depth;
      if (own && (depth === 1 ? state.rowEnd : state.innerRowEnd)) {
        // Nothing shows in the end of a row, but the text of a comment may start or stop there.
        const last = cells[cells.length - 1]?.findLast((block) => block.type === "paragraph");
        if (last?.type === "paragraph") last.children.push(...item.block.children.filter((inline) => inline.type === "comment"));
        const { inserted, deleted } = item.block;
        table.rows.push({ layout: state.row ?? { edges: [], cells: [] }, change: { inserted, deleted }, cells });
        cells = [];
        cell = [];
        continue;
      }
      cell.push(item);
      if (own && (depth === 1 ? item.cellEnd : state.innerCell)) {
        cells.push(this.assemble(cell, depth + 1));
        cell = [];
      }
    }
    if (table) finish();
    return blocks;
  }

  private buildTable(rows: { layout: TableRow; change: Tracked; cells: Block[][] }[]): Table {
    // Rows may have different edges; the grid holds all of them.
    const near = 15;
    const edges: number[] = [];
    for (const edge of rows.flatMap((row) => row.layout.edges).sort((a, b) => a - b)) {
      if (!edges.length || edge - edges[edges.length - 1]! > near) edges.push(edge);
    }
    const column = (edge: number) => {
      const at = edges.findIndex((known) => Math.abs(known - edge) <= near);
      return at < 0 ? 0 : at;
    };
    const first = rows[0]!.layout;
    const table: Table = {
      type: "table", columns: edges.slice(1).map((edge, i) => edge - edges[i]!), align: first.align,
      indent: first.align && first.align !== "left" ? undefined : first.edges[0],
      borders: first.borders, rows: [],
    };
    for (const { layout, change, cells } of rows) {
      const beside = layout.gap ?? DEFAULT_GAP;
      const margins: Margins = { top: 0, left: beside, bottom: 0, right: beside, ...layout.margins };
      const row: Row = { ...change, header: layout.header, height: layout.height, cells: [] };
      cells.forEach((blocks, i) => {
        const info = layout.cells[i];
        const span = layout.edges.length > i + 1 ? Math.max(1, column(layout.edges[i + 1]!) - column(layout.edges[i]!)) : 1;
        const width = layout.edges.length > i + 1 ? layout.edges[i + 1]! - layout.edges[i]! : undefined;
        const previous = row.cells[row.cells.length - 1];
        if (info?.merge === 1 && previous) {
          previous.span += span;
          if (previous.width !== undefined && width) previous.width += width;
          return;
        }
        const cell: Cell = { span, width, background: info?.background, blocks: blocks.length ? blocks : [{ type: "paragraph", props: {}, children: [] }] };
        if (info?.vertical === 1) cell.merge = "continue";
        else if (info && info.vertical >= 2) cell.merge = "start";
        if (info?.align) cell.align = info.align === 1 ? "center" : "bottom";
        cell.margins = { ...margins, ...layout.own?.[i] };
        if (info) cell.borders = compact(info.borders);
        row.cells.push(cell);
      });
      if (row.cells.length) table.rows.push(row);
    }
    if (!table.columns.length) {
      const count = Math.max(1, ...table.rows.map((row) => row.cells.length));
      table.columns = Array.from({ length: count }, () => Math.round(9000 / count));
    }
    shareMargins(table);
    return table;
  }

  private paragraph(from: number, to: number, state: ParaState, header: boolean, flow: FieldFlow): Paragraph {
    const style = this.styleParagraph(state.style);
    const props = difference(this.stateToPara(state), this.stateToPara(style)) as ParaProps;
    if (state.list && this.lists[state.list - 1]) {
      props.list = state.list;
      props.level = Math.min(state.level ?? 0, 8);
    } else {
      if (props.list) delete props.list;
      delete props.level;
    }
    const block: Paragraph = {
      type: "paragraph", style: this.styleId(state.style), props, children: [],
    };
    this.inlines(from, to, state.style, header, flow, block.children);
    if (!block.children.length && to < this.text.length) {
      const [mark] = this.charState(to, state.style);
      block.mark = difference(this.stateToChar(mark), this.stateToChar(this.styleCharacters(state.style)));
    }
    return block;
  }

  /** Formatting at a position and where it ends. */
  private charState(cp: number, paraStyle: number): [CharState, number] {
    const base = this.styleCharacters(paraStyle);
    const piece = this.pieceAt(cp);
    if (!piece) return [{ ...base }, cp + 1];
    const width = piece.wide ? 2 : 1;
    const run = DocReader.runAt(this.charRuns, piece.fc + (cp - piece.start) * width);
    const end = run ? Math.min(piece.end, piece.start + Math.ceil((run.to - piece.fc) / width)) : piece.end;
    const state: CharState = { ...base };
    if (run?.size) this.optional(() => this.applyChar(state, base, this.doc, run.at, run.size), "formatting");
    const change = this.pieceChanges(piece.prm);
    if (change) this.optional(() => this.applyChar(state, base, ...change));
    return [state, Math.max(cp + 1, end)];
  }

  private inlines(from: number, to: number, paraStyle: number, header: boolean, flow: FieldFlow, out: Inline[]) {
    const base = this.stateToChar(this.styleCharacters(paraStyle));
    let cp = from;
    // A link may run over several paragraphs; each gets its own part of it.
    const sink = () => {
      const link = flow.stack.findLast((field) => field.href && field.result);
      if (!link) return out;
      const last = out[out.length - 1];
      if (last?.type === "link" && last.href === link.href) return last.children;
      const children: Inline[] = [];
      out.push({ type: "link", href: link.href!, children });
      return children;
    };
    while (cp < to) {
      const [state, runEnd] = this.charState(cp, paraStyle);
      const end = Math.min(runEnd, to);
      const props = difference(this.stateToChar(state), base) as CharProps;
      const style = state.style !== undefined && this.rawStyles[state.style]?.kind === 2 && this.rawStyles[state.style]!.sti !== 65
        ? this.styleId(state.style) : undefined;
      const change = this.tracked(state);
      let text = "";
      const add = (item: Inline) => { sink().push(item.type === "link" ? item : { ...change, ...item }); };
      const flush = () => {
        if (!text) return;
        const field = flow.stack[flow.stack.length - 1];
        // Of a code that was only changed, the new one counts.
        if (field && !field.result) field.code += state.deleted && !field.deleted ? "" : text;
        else if (field?.kind) {
          if (!field.shown) add({ type: "field", kind: field.kind, text, props });
          field.shown = true;
        } else add({ type: "text", text, props, style });
        text = "";
      };
      const push = (item: Inline) => { flush(); if (flow.stack.every((field) => field.result)) add(item); };
      for (; cp < end; cp++) {
        const char = this.text[cp]!;
        const code = char.charCodeAt(0);
        if (this.marks.size && this.marks.has(cp)) { flush(); this.takeMarks(cp, out); }
        if (state.symbol && (char === "(" || state.special)) {
          flush();
          const font = this.fonts[state.symbol.font];
          add({ type: "text", text: String.fromCharCode(state.symbol.char), props: { ...props, font } });
        } else if (code >= 0x20) {
          text += char;
        } else switch (code) {
          case 0x01: if (state.special) this.optional(() => {
            if (state.formData) {
              const box = this.checkBox(state.picture, flow.stack[flow.stack.length - 1]?.code ?? "");
              if (box) add({ type: "text", text: box, props });
              return;
            }
            const image = this.picture(state.picture);
            if (image) push(image);
          }, "images"); break;
          case 0x02: if (state.special) { flush(); this.optional(() => { const note = this.note(cp); if (note) push(note); }); } break;
          case 0x08: if (state.special) this.optional(() => { const shape = this.shape(cp, header); if (shape) push(shape); }, "images"); break;
          case 0x09: push({ type: "tab" }); break;
          case 0x0b: push({ type: "break", kind: "line" }); break;
          case 0x0c: push({ type: "break", kind: "page" }); break;
          case 0x0e: push({ type: "break", kind: "column" }); break;
          case 0x13: flush(); flow.stack.push({ code: "", result: false, deleted: state.deleted }); break;
          case 0x14: {
            flush();
            const field = flow.stack[flow.stack.length - 1];
            if (field) { field.result = true; Object.assign(field, fieldMeaning(field.code)); }
            break;
          }
          case 0x15: flush(); flow.stack.pop(); break;
          case 0x1e: text += "\u2011"; break;
          case 0x1f: text += "\u00ad"; break;
        }
      }
      flush();
    }
    this.takeMarks(to, out);
  }

  private takeMarks(cp: number, out: Inline[]) {
    out.push(...this.marks.get(cp) ?? []);
    this.marks.delete(cp);
  }

  private noteTexts: { footnote?: Map<number, number>; endnote?: Map<number, number> } = {};

  private note(cp: number): Inline | null {
    for (const kind of ["footnote", "endnote"] as const) {
      const [refs, texts, base] = kind === "footnote"
        ? [Fc.FootnoteRef, Fc.FootnoteText, this.counts.main] as const
        : [Fc.EndnoteRef, Fc.EndnoteText, this.counts.main + this.counts.footnotes + this.counts.headers + this.counts.comments] as const;
      const index = (this.noteTexts[kind] ??= new Map(this.plc(refs, 2).positions.slice(0, -1).map((at, i) => [at, i]))).get(cp);
      if (index === undefined) continue;
      const [at, size] = this.fc(texts);
      if (4 * index + 8 > size) continue;
      const blocks = this.story(base + this.table.u32(at + 4 * index), base + this.table.u32(at + 4 * index + 4));
      // The number in front of the text is written by the program that shows it.
      const first = blocks[0];
      const lead = first?.type === "paragraph" ? first.children[0] : undefined;
      if (lead?.type === "text") lead.text = lead.text.replace(/^\s+/, "");
      return { type: "note", kind, blocks };
    }
    return null;
  }

  /** Check boxes of forms are stored as data behind the field code [MS-DOC 2.9.78]. */
  private checkBox(offset = -1, code: string): string | null {
    if (offset < 0 || !/FORMCHECKBOX/i.test(code)) return null;
    const at = offset + this.data.u16(offset + 4);
    const state = (this.data.u16(at + 4) >> 2) & 31;
    const name = this.data.u16(at + 10);
    const checked = state === 25 ? this.data.u16(at + 14 + 2 * name) : state;
    return checked ? "☒" : "☐";
  }

  private picture(offset = -1): Inline | null {
    if (offset < 0 || offset + 68 > this.data.length) return null;
    const size = this.data.s32(offset);
    const head = this.data.u16(offset + 4);
    const kind = this.data.u16(offset + 6);
    const scale = (value: number) => (value || 1000) / 1000;
    const width = Math.round(this.data.s16(offset + 28) * scale(this.data.u16(offset + 32)));
    const height = Math.round(this.data.s16(offset + 30) * scale(this.data.u16(offset + 34)));
    let at = offset + head;
    if (kind === 0x66) at += 1 + this.data.u8(at);
    const image = firstImage(this.data, at, offset + size);
    if (!image) { this.losses.add("images"); return null; }
    return { type: "image", image, width: Math.abs(width) || 2880, height: Math.abs(height) || 2160 };
  }

  private readDrawings() {
    const [at, size] = this.fc(Fc.Drawings);
    if (!size) return;
    const end = at + size;
    const [group] = records(this.table, at, end);
    if (!group || group.type !== 0xf000) return;
    for (const entry of find(this.table, group.at, group.at + group.size, 0xf007)) {
      const place = this.table.u32(entry.at + 28);
      let image: ImageData | null = null;
      this.optional(() => {
        const inside = entry.at + 36 + this.table.u8(entry.at + 33);
        image = entry.size > inside - entry.at ? firstImage(this.table, inside, entry.at + entry.size)
          : place !== 0xffffffff && this.table.u32(entry.at + 20) ? firstImage(this.doc, place, place + 8 + this.doc.u32(place + 4)) : null;
      });
      this.blips.push(image);
    }
    let next = group.at + group.size;
    while (next + 9 < end) {
      const [drawing] = records(this.table, next + 1, end); // One byte tells main text from headers.
      if (!drawing) break;
      for (const shape of find(this.table, drawing.at, drawing.at + drawing.size, 0xf004)) {
        const properties = new Map<number, number>();
        let id = 0;
        for (const record of records(this.table, shape.at, shape.at + shape.size)) {
          if (record.type === 0xf00a) id = this.table.u32(record.at);
          if (record.type === 0xf00b) shapeProperties(this.table, record).forEach((value, key) => properties.set(key, value));
        }
        if (id) this.shapes.set(id, properties);
      }
      next = drawing.at + drawing.size;
    }
  }

  private anchors: Partial<Record<Fc, Map<number, number>>> = {};

  private shape(cp: number, header: boolean): Inline | null {
    const { main, footnotes, headers, comments, endnotes, boxes } = this.counts;
    const index = header ? Fc.HeaderShapes : Fc.Shapes;
    const base = header ? main + footnotes : 0;
    if (!this.anchors[index]) {
      const { positions, records: found } = this.plc(index, 26);
      this.anchors[index] = new Map(found.map((record, i) => [positions[i]!, record]));
    }
    const at = this.anchors[index]!.get(cp - base);
    if (at === undefined) return null;
    const properties = this.shapes.get(this.table.s32(at));
    const [left, top, right, bottom] = [4, 8, 12, 16].map((offset) => this.table.s32(at + offset)) as [number, number, number, number];
    const flags = this.table.u16(at + 20);
    const wrap = (flags >> 5) & 15;
    const float: Float = {
      x: left, y: top,
      fromX: (["margin", "page", "column"] as const)[(flags >> 1) & 3] ?? "column",
      fromY: (["margin", "page", "paragraph"] as const)[(flags >> 3) & 3] ?? "paragraph",
      wrap: wrap === 3 ? "none" : wrap === 1 ? "topAndBottom" : "square",
      behind: wrap === 3 && (flags & 0x4000) !== 0,
    };
    const size = { width: Math.max(20, right - left), height: Math.max(20, bottom - top) };
    const picture = properties?.get(0x104);
    if (picture) {
      const image = this.blips[picture - 1];
      if (image) return { type: "image", image, ...size, float };
      this.losses.add("images");
      return null;
    }
    const text = properties?.get(0x80);
    if (text) {
      const { positions } = this.plc(header ? Fc.HeaderTextBoxes : Fc.TextBoxes, 22);
      const story = main + footnotes + headers + comments + endnotes + (header ? boxes : 0);
      const number = (text >>> 16) - 1;
      if (number >= 0 && number + 1 < positions.length) {
        const blocks = this.story(story + positions[number]!, story + positions[number + 1]!);
        while (blocks.length > 1 && isEmpty(blocks[blocks.length - 1]!)) blocks.pop();
        if (blocks.length) return { type: "textbox", blocks, ...size, float, ...boxColors(properties!) };
      }
    }
    this.losses.add("objects");
    return null;
  }

  // ---- Sections ------------------------------------------------------------

  private readSections(): Section[] {
    const { positions, records: found } = this.plc(Fc.Sections, 12);
    const { main } = this.counts;
    const sections: Section[] = [];
    let start = 0;
    const count = Math.max(1, found.length);
    for (let i = 0; i < count; i++) {
      const end = i === count - 1 ? main : Math.min(main, positions[i + 1]!);
      const section: Section = { ...emptySection(), width: 12240, height: 15840, left: 1800, right: 1800, top: 1440, bottom: 1440, headerDistance: 720, footerDistance: 720 };
      if (found[i] !== undefined) this.optional(() => this.sectionProperties(section, this.table.u32(found[i]! + 2)), "formatting");
      else Object.assign(section, A4);
      section.blocks = this.story(start, end);
      if (!section.blocks.length) section.blocks.push({ type: "paragraph", props: {}, children: [] });
      sections.push(section);
      start = end;
    }
    return sections;
  }

  private readonly titlePages = new Set<Section>();

  private sectionProperties(section: Section, at: number) {
    if (at === 0xffffffff) return;
    const doc = this.doc;
    const lines: LineNumbers = { every: 0, first: 1, restart: "newPage" };
    for (const sprm of sprms(doc, at + 2, doc.u16(at))) {
      switch (sprm.op) {
        case 0x5015: lines.every = doc.u16(sprm.at); break;
        case 0x3013: lines.restart = (["newPage", "newSection", "continuous"] as const)[doc.u8(sprm.at)] ?? "newPage"; break;
        case 0x501b: lines.first = doc.u16(sprm.at) + 1; break;
        case 0x9016: lines.distance = doc.u16(sprm.at) || undefined; break;
        case 0x3009: section.start = (["continuous", "nextPage", "nextPage", "evenPage", "oddPage"] as const)[doc.u8(sprm.at)] ?? "nextPage"; break;
        case 0x300a: if (doc.u8(sprm.at)) this.titlePages.add(section); break;
        case 0xb01f: section.width = doc.u16(sprm.at); break;
        case 0xb020: section.height = doc.u16(sprm.at); break;
        case 0xb021: section.left = doc.u16(sprm.at); break;
        case 0xb022: section.right = doc.u16(sprm.at); break;
        case 0x9023: section.top = Math.abs(doc.s16(sprm.at)); break;
        case 0x9024: section.bottom = Math.abs(doc.s16(sprm.at)); break;
        case 0xb017: section.headerDistance = doc.u16(sprm.at); break;
        case 0xb018: section.footerDistance = doc.u16(sprm.at); break;
        case 0x500b: section.columns = doc.u16(sprm.at) + 1; break;
        case 0x900c: section.columnGap = doc.u16(sprm.at); break;
      }
    }
    if (lines.every) section.lineNumbers = lines;
  }

  private readHeaders(sections: Section[]) {
    const [at, size] = this.fc(Fc.Headers);
    if (!size) return;
    const base = this.counts.main + this.counts.footnotes;
    const position = (index: number) => 4 * index + 4 <= size ? this.table.u32(at + 4 * index) : -1;
    const story = (index: number): Block[] | undefined => {
      const from = position(index);
      const to = position(index + 1);
      if (from < 0 || to <= from) return undefined;
      // Every story ends with one extra paragraph mark.
      return this.story(base + from, base + Math.max(from, to - 1), true);
    };
    // Where even pages have their own header, Word says so in the document properties.
    const facing = this.fc(Fc.Properties);
    const evenPages = facing[1] > 0 && (this.table.u8(facing[0]) & 1) === 1;
    sections.forEach((section, i) => {
      const first = 6 + 6 * i;
      const before = sections[i - 1];
      const pick = (index: number, inherited?: Block[]) => story(index) ?? inherited;
      section.header.default = pick(first + 1, before?.header.default);
      section.footer.default = pick(first + 3, before?.footer.default);
      if (evenPages) {
        section.header.even = pick(first, before?.header.even);
        section.footer.even = pick(first + 2, before?.footer.even);
      }
      if (this.titlePages.has(section)) {
        section.header.first = pick(first + 4, before?.header.first) ?? [];
        section.footer.first = pick(first + 5, before?.footer.first) ?? [];
      }
    });
  }
}

/** Text boxes are white with a black frame unless they say otherwise [MS-ODRAW 2.3.7, 2.3.8]. */
function boxColors(properties: Map<number, number>): { border?: string; background?: string } {
  const on = (key: number, bit: number) => {
    const value = properties.get(key) ?? 0;
    return !(value & (bit << 16)) || (value & bit) !== 0;
  };
  // Colours are 0xBBGGRR; other kinds, such as scheme colours, use the default.
  const color = (key: number, byDefault: string) => {
    const value = properties.get(key);
    return value === undefined || value >>> 24 ? byDefault
      : [value & 255, (value >> 8) & 255, (value >> 16) & 255].map((part) => part.toString(16).padStart(2, "0")).join("").toUpperCase();
  };
  return { background: on(0x1bf, 0x10) ? color(0x181, "FFFFFF") : undefined, border: on(0x1ff, 8) ? color(0x1c0, "000000") : undefined };
}

interface FieldFlow {
  stack: { code: string; result: boolean; deleted?: boolean; href?: string; kind?: "PAGE" | "NUMPAGES"; shown?: boolean }[];
}

/** What a field code means here; all others just keep their last result. */
export function fieldMeaning(code: string): { href?: string; kind?: "PAGE" | "NUMPAGES" } {
  const words = code.trim().match(/"[^"]*"|\S+/g) ?? [];
  const name = words[0]?.toUpperCase();
  if (name === "PAGE" || name === "NUMPAGES") return { kind: name };
  if (name !== "HYPERLINK") return {};
  let href = "";
  let anchor = "";
  for (let i = 1; i < words.length; i++) {
    const word = words[i]!;
    if (word.toLowerCase() === "\\l") anchor = words[++i]?.replace(/"/g, "") ?? "";
    else if (/^\\[ot]$/i.test(word)) i++;
    else if (!word.startsWith("\\") && !href) href = word.replace(/"/g, "");
  }
  // Jumps inside the document need bookmarks, which are not carried over.
  return href ? { href: anchor ? `${href}#${anchor}` : href } : {};
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** What has to be written on top of `base` to get `own`. */
export function difference<T extends object>(own: T, base: Partial<T>): T {
  const out: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(own), ...Object.keys(base)]) as Set<keyof T & string>) {
    if (same(own[key], base[key])) continue;
    if (own[key] !== undefined) out[key] = own[key];
    // Switched off again: needs a value of its own.
    else if (typeof base[key] === "boolean") out[key] = false;
    else if (key === "underline") out[key] = "none";
    else if (key === "color") out[key] = "auto";
  }
  return out as T;
}

export const compact = <T extends object>(value: T): T | undefined => {
  const entries = Object.entries(value).filter(([, item]) => item !== undefined);
  return entries.length ? Object.fromEntries(entries) as T : undefined;
};

const isEmpty = (block: Block) => block.type === "paragraph" && !block.children.length;
