// Word documents to the document model. The editor works on DOCX itself; this
// is only the way from there to OpenDocument.

import { imageExtension, unzip } from "./bytes";
import {
  FormatError, SIDES, emptySection, localTime, type Block, type Border, type Borders, type Cell, type CharProps, type Comment, type DocModel,
  type Float, type ImageData, type Inline, type ListDef, type ListLevel, type Margins, type Paragraph, type ParaProps, type Revision, type Section,
  type Style, type Table, type Tracked,
} from "./model";
import { child, descendants, elements, parseXml, textOf, type XmlElement } from "./xml";

type Relations = Map<string, { target: string; external: boolean }>;
interface Part { path: string; relations: Relations }
interface Field { code: string; result: boolean; deleted: boolean; out: Inline[] }

const HIGHLIGHTS: Record<string, string> = { black: "000000", blue: "0000FF", cyan: "00FFFF", green: "00FF00", magenta: "FF00FF",
  red: "FF0000", yellow: "FFFF00", white: "FFFFFF", darkBlue: "000080", darkCyan: "008080", darkGreen: "008000", darkMagenta: "800080",
  darkRed: "800000", darkYellow: "808000", darkGray: "808080", lightGray: "C0C0C0" };

const val = (parent: XmlElement | undefined, name: string) => child(parent, name)?.attrs["w:val"];
const number = (value: string | undefined) => { const parsed = parseFloat(value ?? ""); return Number.isFinite(parsed) ? parsed : undefined; };
const on = (parent: XmlElement | undefined, name: string): boolean | undefined => {
  const found = child(parent, name);
  return found && !/^(0|false|off|none)$/.test(found.attrs["w:val"] ?? "1");
};
const color = (value: string | undefined) => /^[0-9a-f]{6}$/i.test(value ?? "") ? value!.toUpperCase() : value === "auto" ? "auto" : undefined;
const shade = (parent: XmlElement | undefined) => {
  const fill = color(child(parent, "w:shd")?.attrs["w:fill"]);
  return fill === "auto" ? undefined : fill;
};
const revision = (element: XmlElement): Revision => ({ author: element.attrs["w:author"] ?? "", date: localTime(element.attrs["w:date"], false) });
const twips = (emu: string | undefined) => Math.round((number(emu) ?? 0) / 635);

export function readDocx(bytes: Uint8Array): DocModel {
  return new DocxReader(unzip(bytes)).read();
}

class DocxReader {
  private readonly theme: Record<string, string> = {};
  private readonly tableStyles = new Map<string, XmlElement>();
  private plainTable?: string;
  /** Before Word 2013 the indent of a table was that of the text in it. */
  private indentsText = true;
  private readonly lists: ListDef[] = [];
  private readonly listIds = new Map<string, number>();
  private readonly losses: DocModel["losses"] = new Set();
  private readonly images = new Map<string, ImageData>();
  private readonly notes = { footnote: new Map<string, XmlElement>(), endnote: new Map<string, XmlElement>() };
  private readonly noteParts: Partial<Record<"footnote" | "endnote", Part>> = {};
  private defaultStyle?: string;

  constructor(private readonly files: Record<string, Uint8Array>) {}

  private xml(path: string | undefined): XmlElement | undefined {
    const bytes = path === undefined ? undefined : this.files[path];
    return bytes && parseXml(bytes);
  }

  private part(path: string): Part {
    const relations: Relations = new Map();
    const folder = path.slice(0, path.lastIndexOf("/") + 1);
    for (const relation of elements(this.xml(path.replace(/([^/]+)$/, "_rels/$1.rels")))) {
      const { Id, Target = "", TargetMode, Type = "" } = relation.attrs;
      const external = TargetMode === "External";
      const target = external ? Target : resolvePath(folder, Target);
      relations.set(Id!, { target, external });
      relations.set(Type.slice(Type.lastIndexOf("/") + 1), { target, external }); // By kind: styles, numbering, …
    }
    return { path, relations };
  }

  read(): DocModel {
    const path = this.part("").relations.get("officeDocument")?.target ?? "word/document.xml";
    const main = this.part(path);
    const body = child(this.xml(path), "w:body");
    if (!body) throw new FormatError("damaged", "no document body");
    const related = (kind: string) => this.xml(main.relations.get(kind)?.target);

    const fonts = child(child(related("theme"), "a:themeElements"), "a:fontScheme");
    for (const kind of ["major", "minor"]) {
      const face = child(child(fonts, `a:${kind}Font`), "a:latin")?.attrs.typeface;
      if (face) this.theme[kind] = face;
    }
    const styleRoot = related("styles");
    const defaults = child(styleRoot, "w:docDefaults");
    const styles = this.styles(styleRoot, child(child(defaults, "w:pPrDefault"), "w:pPr"));
    this.numbering(related("numbering"));
    for (const kind of ["footnote", "endnote"] as const) {
      const target = main.relations.get(`${kind}s`)?.target;
      if (!target) continue;
      this.noteParts[kind] = this.part(target);
      for (const note of elements(this.xml(target), `w:${kind}`)) this.notes[kind].set(note.attrs["w:id"] ?? "", note);
    }

    const settings = related("settings");
    const mode = elements(child(settings, "w:compat"), "w:compatSetting").find((setting) => setting.attrs["w:name"] === "compatibilityMode");
    this.indentsText = (number(mode?.attrs["w:val"]) ?? 12) < 15;
    this.readComments(main, body);

    const sections: Section[] = [];
    let blocks: Block[] = [];
    const evenPages = on(settings, "w:evenAndOddHeaders") === true;
    const finish = (properties: XmlElement | undefined) => {
      sections.push(this.section(properties, blocks, sections[sections.length - 1], evenPages, main));
      blocks = [];
    };
    for (const element of this.unwrapped(body)) {
      if (element.name === "w:sectPr") { finish(element); continue; }
      this.block(element, main, blocks);
      const inner = child(child(element, "w:pPr"), "w:sectPr");
      if (element.name === "w:p" && inner) finish(inner);
    }
    if (blocks.length || !sections.length) finish(undefined);

    const core = this.xml(this.part("").relations.get("core-properties")?.target);
    const about = (name: string) => { const found = child(core, name); return found ? textOf(found) || undefined : undefined; };
    const runDefaults = child(child(defaults, "w:rPrDefault"), "w:rPr");
    return {
      title: about("dc:title"), author: about("dc:creator"), language: child(runDefaults, "w:lang")?.attrs["w:val"],
      defaults: { font: "Times New Roman", size: 20, ...this.charProps(runDefaults) },
      styles, lists: this.lists, sections, comments: [...this.comments.values()], tracking: on(settings, "w:trackRevisions"), losses: this.losses,
    };
  }

  // ---- Comments and changes --------------------------------------------------

  private readonly comments = new Map<string, Comment>();
  /** Replies that the text does not mention; they go where the comment is. */
  private readonly silent = new Map<string, string[]>();
  private readonly started = new Set<string>();
  private readonly ended = new Set<string>();
  private change: Tracked = {};

  private readComments(main: Part, body: XmlElement) {
    const target = main.relations.get("comments")?.target;
    const root = this.xml(target);
    if (!root) return;
    const part = this.part(target!);
    const byParagraph = new Map<string, string>();
    elements(root, "w:comment").forEach((element, index) => {
      const id = element.attrs["w:id"] ?? "";
      this.comments.set(id, {
        id: index, author: element.attrs["w:author"] ?? "", initials: element.attrs["w:initials"] || undefined,
        date: localTime(element.attrs["w:date"], false), blocks: trimNote(this.blocks(element, part)),
      });
      for (const paragraph of descendants(element, "w:p")) byParagraph.set(paragraph.attrs["w14:paraId"] ?? "", id);
    });
    const mentioned = new Set(["w:commentRangeStart", "w:commentReference"].flatMap((name) => descendants(body, name)).map((mark) => mark.attrs["w:id"]));
    for (const entry of elements(this.xml(main.relations.get("commentsExtended")?.target), "w15:commentEx")) {
      const id = byParagraph.get(entry.attrs["w15:paraId"] ?? "-");
      const comment = this.comments.get(id ?? "");
      if (!comment) continue;
      if (/^(1|true|on)$/.test(entry.attrs["w15:done"] ?? "")) comment.resolved = true;
      const parent = byParagraph.get(entry.attrs["w15:paraIdParent"] ?? "-");
      if (parent === undefined || parent === id) continue;
      comment.parent = this.comments.get(parent)!.id;
      if (!mentioned.has(id!)) this.silent.set(parent, [...this.silent.get(parent) ?? [], id!]);
    }
  }

  /** The marks of a comment and of the replies that have none. */
  private commentMarks(element: XmlElement): Inline[] {
    const id = element.attrs["w:id"] ?? "";
    const all = [id, ...this.silent.get(id) ?? []].flatMap((key) => this.comments.get(key)?.id ?? []);
    const marks = (at: "start" | "end") => all.map((comment): Inline => ({ type: "comment", id: comment, at }));
    // The reference comes last and makes up for a mark that is missing.
    const once = (at: "start" | "end") => {
      const done = at === "start" ? this.started : this.ended;
      return done.has(id) ? [] : (done.add(id), marks(at));
    };
    if (element.name === "w:commentRangeStart") return once("start");
    return element.name === "w:commentRangeEnd" && !this.started.has(id) ? [] : [...once("start"), ...once("end")];
  }

  /** Runs with other tracked changes than the text around: none, or one more. */
  private within<T>(change: Tracked, read: () => T): T {
    const outer = this.change;
    this.change = change;
    try { return read(); } finally { this.change = outer; }
  }

  // ---- Properties ------------------------------------------------------------

  private styles(root: XmlElement | undefined, paraDefaults: XmlElement | undefined): Style[] {
    const styles: Style[] = [];
    const base = this.paraProps(paraDefaults);
    for (const element of elements(root, "w:style")) {
      const id = element.attrs["w:styleId"] ?? "";
      const type = element.attrs["w:type"];
      if (type === "table") {
        this.tableStyles.set(id, element);
        if (/^(1|true|on)$/.test(element.attrs["w:default"] ?? "")) this.plainTable = id;
      }
      if (type !== "paragraph" && type !== "character") continue;
      const isDefault = type === "paragraph" && /^(1|true|on)$/.test(element.attrs["w:default"] ?? "");
      if (isDefault) this.defaultStyle = id;
      const basedOn = val(element, "w:basedOn");
      const para = this.paraProps(child(element, "w:pPr"));
      styles.push({
        id, type, isDefault: isDefault || undefined, name: val(element, "w:name") ?? id, basedOn, next: val(element, "w:next"),
        char: this.charProps(child(element, "w:rPr")),
        // Document wide spacing has no place of its own in the model.
        para: type === "paragraph" && !basedOn ? { ...base, ...para } : para,
      });
    }
    if (!this.defaultStyle) {
      this.defaultStyle = "Normal";
      styles.unshift({ id: "Normal", name: "Normal", type: "paragraph", isDefault: true, char: {}, para: base });
    }
    return styles;
  }

  private charProps(element: XmlElement | undefined): CharProps {
    const props: CharProps = {};
    if (!element) return props;
    const fonts = child(element, "w:rFonts")?.attrs;
    const theme = fonts?.["w:asciiTheme"] ?? fonts?.["w:hAnsiTheme"];
    const font = (theme && this.theme[theme.startsWith("major") ? "major" : "minor"]) || fonts?.["w:ascii"] || fonts?.["w:hAnsi"];
    if (font) props.font = font;
    const flags = { bold: "w:b", italic: "w:i", strike: "w:strike", caps: "w:caps", smallCaps: "w:smallCaps", hidden: "w:vanish",
      outline: "w:outline", shadow: "w:shadow", emboss: "w:emboss", imprint: "w:imprint" } as const;
    for (const [key, name] of Object.entries(flags) as [keyof typeof flags, string][]) {
      const value = on(element, name);
      if (value !== undefined) props[key] = value;
    }
    if (on(element, "w:dstrike")) props.strike = true;
    const size = number(val(element, "w:sz"));
    if (size) props.size = size;
    if (color(val(element, "w:color"))) props.color = color(val(element, "w:color"));
    if (val(element, "w:u")) props.underline = val(element, "w:u");
    const background = HIGHLIGHTS[val(element, "w:highlight") ?? ""] ?? shade(element);
    if (background) props.background = background;
    const vertical = val(element, "w:vertAlign");
    if (vertical === "superscript") props.vertical = "super";
    if (vertical === "subscript") props.vertical = "sub";
    // White letters that only their coloured line shows would not be seen without it.
    const line = child(element, "w14:textOutline");
    if (line && !child(line, "w14:noFill") && props.color === "FFFFFF") Object.assign(props, { color: "auto", outline: true });
    return props;
  }

  private paraProps(element: XmlElement | undefined): ParaProps {
    const props: ParaProps = {};
    if (!element) return props;
    const align = val(element, "w:jc");
    if (align) props.align = align === "center" ? "center" : align === "right" || align === "end" ? "right" : align === "both" || align === "distribute" ? "justify" : "left";
    const indent = child(element, "w:ind")?.attrs ?? {};
    const spacing = child(element, "w:spacing")?.attrs ?? {};
    const set = (key: "left" | "right" | "before" | "after", ...values: (string | undefined)[]) => {
      const value = values.map(number).find((item) => item !== undefined);
      if (value !== undefined) props[key] = value;
    };
    set("left", indent["w:left"], indent["w:start"]);
    set("right", indent["w:right"], indent["w:end"]);
    set("before", /^(1|true|on)$/.test(spacing["w:beforeAutospacing"] ?? "") ? "280" : spacing["w:before"]);
    set("after", /^(1|true|on)$/.test(spacing["w:afterAutospacing"] ?? "") ? "280" : spacing["w:after"]);
    const hanging = number(indent["w:hanging"]);
    const firstLine = hanging !== undefined ? -hanging : number(indent["w:firstLine"]);
    if (firstLine !== undefined) props.firstLine = firstLine;
    const line = number(spacing["w:line"]);
    if (line) {
      props.line = line;
      const rule = spacing["w:lineRule"];
      props.lineRule = rule === "exact" || rule === "atLeast" ? rule : "auto";
    }
    const flags = { keepNext: "w:keepNext", keepLines: "w:keepLines", pageBreakBefore: "w:pageBreakBefore", contextualSpacing: "w:contextualSpacing", unnumbered: "w:suppressLineNumbers" } as const;
    for (const [key, name] of Object.entries(flags) as [keyof typeof flags, string][]) {
      const value = on(element, name);
      if (value !== undefined) props[key] = value;
    }
    if (shade(element)) props.background = shade(element);
    const edges = borders(child(element, "w:pBdr"));
    if (edges) props.borders = edges;
    const outline = number(val(element, "w:outlineLvl"));
    if (outline !== undefined && outline < 9) props.outline = outline;
    const stops = elements(child(element, "w:tabs"), "w:tab").filter((stop) => stop.attrs["w:val"] !== "clear");
    if (stops.length) {
      props.tabs = stops.map((stop) => {
        const kind = stop.attrs["w:val"];
        const leader = stop.attrs["w:leader"];
        return { position: number(stop.attrs["w:pos"]) ?? 0,
          align: kind === "center" || kind === "decimal" ? kind : kind === "right" || kind === "end" ? "right" : "left",
          leader: leader === "dot" || leader === "hyphen" || leader === "underscore" ? leader : leader === "middleDot" ? "dot" : undefined };
      });
    }
    const list = child(element, "w:numPr");
    if (list) {
      const id = val(list, "w:numId");
      if (id !== undefined) props.list = this.listIds.get(id) ?? (id === "0" ? 0 : undefined);
      const level = number(val(list, "w:ilvl"));
      if (level !== undefined) props.level = level;
      if (props.list === undefined) delete props.list;
      if (id !== undefined && id !== "0" && !this.numberingRead) this.pendingLists.push([props, id]);
    }
    return props;
  }

  // Styles name lists before the numbering part has been read.
  private numberingRead = false;
  private readonly pendingLists: [ParaProps, string][] = [];

  private numbering(root: XmlElement | undefined) {
    const abstract = new Map(elements(root, "w:abstractNum").map((element) => [element.attrs["w:abstractNumId"], element]));
    const levels = (element: XmlElement | undefined): ListLevel[] => {
      const out: ListLevel[] = Array.from({ length: 9 }, () => ({ format: "none", text: "", start: 1, left: 0, hanging: 0 }));
      for (const level of elements(element, "w:lvl")) {
        const index = number(level.attrs["w:ilvl"]) ?? 0;
        if (index in out) out[index] = this.listLevel(level);
      }
      return out;
    };
    for (const element of elements(root, "w:num")) {
      const base = val(element, "w:abstractNumId");
      const list: ListDef = { id: this.lists.length + 1, levels: levels(abstract.get(base ?? "")), group: base };
      for (const change of elements(element, "w:lvlOverride")) {
        const index = number(change.attrs["w:ilvl"]) ?? 0;
        const own = child(change, "w:lvl");
        if (own && index in list.levels) { list.levels[index] = this.listLevel(own); delete list.group; }
        const start = number(val(change, "w:startOverride"));
        if (start !== undefined) (list.starts ??= {})[index] = start;
      }
      this.lists.push(list);
      this.listIds.set(element.attrs["w:numId"] ?? "", list.id);
    }
    this.numberingRead = true;
    for (const [props, id] of this.pendingLists) {
      const list = this.listIds.get(id);
      if (list) props.list = list;
    }
  }

  private listLevel(element: XmlElement): ListLevel {
    const para = this.paraProps(child(element, "w:pPr"));
    return {
      format: val(element, "w:numFmt") ?? "decimal", text: val(element, "w:lvlText") ?? "", start: number(val(element, "w:start")) ?? 1,
      left: para.left ?? 0, hanging: -(para.firstLine ?? 0), font: this.charProps(child(element, "w:rPr")).font,
    };
  }

  private section(element: XmlElement | undefined, blocks: Block[], before: Section | undefined, evenPages: boolean, main: Part): Section {
    const section: Section = { ...emptySection(), blocks };
    const size = child(element, "w:pgSz")?.attrs ?? {};
    const margin = child(element, "w:pgMar")?.attrs ?? {};
    const columns = child(element, "w:cols")?.attrs ?? {};
    section.width = number(size["w:w"]) ?? section.width;
    section.height = number(size["w:h"]) ?? section.height;
    for (const side of ["top", "bottom", "left", "right"] as const) section[side] = Math.abs(number(margin[`w:${side}`]) ?? section[side]);
    section.headerDistance = number(margin["w:header"]) ?? section.headerDistance;
    section.footerDistance = number(margin["w:footer"]) ?? section.footerDistance;
    section.columns = Math.max(1, number(columns["w:num"]) ?? 1);
    section.columnGap = number(columns["w:space"]) ?? 708;
    if (section.columns > 1 && /^(1|true|on)$/.test(columns["w:sep"] ?? "")) section.columnLine = true;
    const frame = child(element, "w:pgBorders");
    const edges = borders(frame) ?? {};
    for (const side of SIDES) {
      const line = edges[side];
      if (!line || line.style === "none") continue;
      const space = (number((child(frame, `w:${side}`))?.attrs["w:space"]) ?? 0) * 20;
      section.border ??= { lines: {}, gap: {} };
      section.border.lines[side] = line;
      section.border.gap[side] = frame!.attrs["w:offsetFrom"] === "page" ? space : Math.max(0, section[side] - space);
    }
    const lines = child(element, "w:lnNumType")?.attrs ?? {};
    const every = number(lines["w:countBy"]);
    // Word stores one less than the first number.
    if (every) section.lineNumbers = { every, first: (number(lines["w:start"]) ?? 0) + 1, distance: number(lines["w:distance"]) || undefined, restart: lines["w:restart"] === "newSection" || lines["w:restart"] === "continuous" ? lines["w:restart"] : "newPage" };
    const start = val(element, "w:type");
    section.start = start === "continuous" || start === "evenPage" || start === "oddPage" ? start : "nextPage";
    const titlePage = on(element, "w:titlePg") === true;
    for (const area of ["header", "footer"] as const) {
      const found = Object.fromEntries(elements(element, `w:${area}Reference`).map((ref) => [ref.attrs["w:type"] ?? "default", ref.attrs["r:id"] ?? ""])) as Record<string, string | undefined>;
      for (const kind of ["default", "first", "even"] as const) {
        if ((kind === "first" && !titlePage) || (kind === "even" && !evenPages)) continue;
        const target = main.relations.get(found[kind] ?? "")?.target;
        const root = this.xml(target);
        if (root) {
          const part = this.part(target!);
          section[area][kind] = this.blocks(root, part);
        } else section[area][kind] = before?.[area][kind] ?? (kind === "default" ? undefined : []);
      }
    }
    return section;
  }

  // ---- Blocks --------------------------------------------------------------

  /** Children with the wrappers that only add meaning taken off. */
  private *unwrapped(parent: XmlElement): Generator<XmlElement> {
    for (const element of elements(parent)) {
      switch (element.name) {
        case "w:sdt": { const content = child(element, "w:sdtContent"); if (content) yield* this.unwrapped(content); break; }
        case "w:ins": case "w:moveTo": case "w:del": case "w:moveFrom": {
          // Whoever takes the elements sees the change that they are in.
          const outer = this.change;
          this.change = { ...outer, [element.name === "w:ins" || element.name === "w:moveTo" ? "inserted" : "deleted"]: revision(element) };
          yield* this.unwrapped(element);
          this.change = outer;
          break;
        }
        case "w:customXml": case "w:smartTag": case "w:dir": case "w:bdo": yield* this.unwrapped(element); break;
        case "mc:AlternateContent": {
          const choice = child(element, "mc:Choice") ?? child(element, "mc:Fallback");
          if (choice) yield* this.unwrapped(choice);
          break;
        }
        default: yield element;
      }
    }
  }

  private blocks(parent: XmlElement, part: Part): Block[] {
    const blocks: Block[] = [];
    const waiting = this.waiting;
    this.waiting = [];
    for (const element of this.unwrapped(parent)) this.block(element, part, blocks);
    this.waiting = waiting;
    return blocks;
  }

  /** Marks of comments between two paragraphs. */
  private waiting: Inline[] = [];

  private block(element: XmlElement, part: Part, out: Block[]) {
    if (element.name === "w:p") {
      const paragraph = this.paragraph(element, part);
      paragraph.children.unshift(...this.waiting.splice(0));
      out.push(paragraph);
    }
    else if (element.name === "w:commentRangeStart") this.waiting.push(...this.commentMarks(element));
    else if (element.name === "w:commentRangeEnd") {
      const last = out[out.length - 1];
      (last?.type === "paragraph" ? last.children : this.waiting).push(...this.commentMarks(element));
    }
    else if (element.name === "w:tbl") out.push(this.table(element, part));
    else if (element.name === "w:altChunk") this.losses.add("objects");
  }

  private paragraph(element: XmlElement, part: Part): Paragraph {
    const properties = child(element, "w:pPr");
    const block: Paragraph = {
      type: "paragraph", style: val(properties, "w:pStyle") ?? this.defaultStyle, props: this.paraProps(properties), children: [],
    };
    const end = child(properties, "w:rPr");
    const mark = this.charProps(end);
    if (Object.keys(mark).length) block.mark = mark;
    const [inserted, deleted] = [child(end, "w:ins") ?? child(end, "w:moveTo"), child(end, "w:del") ?? child(end, "w:moveFrom")];
    if (inserted) block.inserted = revision(inserted);
    if (deleted) block.deleted = revision(deleted);
    this.inlines(element, part, block.children, { stack: [] });
    return block;
  }

  private inlines(parent: XmlElement, part: Part, out: Inline[], fields: { stack: Field[] }) {
    // While a field's code is read nothing shows; its result goes where the field ends up.
    const target = () => {
      const field = fields.stack[fields.stack.length - 1];
      return field ? (field.result ? field.out : null) : out;
    };
    // Links are not tracked themselves, and their text already is.
    const add = (...items: Inline[]) => {
      target()?.push(...items.map((item) => item.type === "link" || item.type === "comment" ? item : { ...this.change, ...item }));
    };
    for (const element of this.unwrapped(parent)) {
      switch (element.name) {
        case "w:r": this.run(element, part, fields, add); break;
        case "w:hyperlink": {
          const children: Inline[] = [];
          this.inlines(element, part, children, { stack: [] });
          const link = part.relations.get(element.attrs["r:id"] ?? "");
          if (link?.external) {
            const anchor = element.attrs["w:anchor"];
            add({ type: "link", href: anchor ? `${link.target}#${anchor}` : link.target, children });
          } else add(...children);
          break;
        }
        case "w:fldSimple": {
          const children: Inline[] = [];
          this.inlines(element, part, children, { stack: [] });
          add(...fieldResult(element.attrs["w:instr"] ?? "", children));
          break;
        }
        case "m:oMath": case "m:oMathPara": {
          this.losses.add("equations");
          const text = descendants(element, "m:t").map(textOf).join("");
          if (text) add({ type: "text", text, props: {} });
          break;
        }
        case "w:commentRangeStart": case "w:commentRangeEnd": (target() ?? out).push(...this.commentMarks(element)); break;
      }
    }
  }

  private run(element: XmlElement, part: Part, fields: { stack: Field[] }, add: (...items: Inline[]) => void) {
    const properties = child(element, "w:rPr");
    const props = this.charProps(properties);
    const style = val(properties, "w:rStyle");
    const text = (value: string, own = props) => add({ type: "text", text: value, props: own, style });
    for (const item of this.unwrapped(element)) {
      switch (item.name) {
        case "w:t": case "w:delText": text(textOf(item)); break;
        case "w:tab": case "w:ptab": add({ type: "tab", props }); break;
        case "w:br": case "w:cr": {
          const kind = item.attrs["w:type"];
          add({ type: "break", kind: kind === "page" || kind === "column" ? kind : "line" });
          break;
        }
        case "w:noBreakHyphen": text("\u2011"); break;
        case "w:softHyphen": text("\u00ad"); break;
        case "w:sym": text(String.fromCodePoint(parseInt(item.attrs["w:char"] ?? "20", 16) || 32), { ...props, font: item.attrs["w:font"] ?? props.font }); break;
        case "w:fldChar": {
          const type = item.attrs["w:fldCharType"];
          if (type === "begin") fields.stack.push({ code: "", result: false, deleted: !!this.change.deleted, out: [] });
          else if (type === "separate") { const field = fields.stack[fields.stack.length - 1]; if (field) field.result = true; }
          else if (type === "end") {
            const field = fields.stack.pop();
            if (field) add(...fieldResult(field.code, field.out, props));
          }
          break;
        }
        case "w:instrText": case "w:delInstrText": {
          const field = fields.stack[fields.stack.length - 1];
          // Of a code that was only changed, the new one counts.
          if (field && (field.deleted || !this.change.deleted)) field.code += textOf(item);
          break;
        }
        case "w:footnoteReference": case "w:endnoteReference": {
          const kind = item.name === "w:footnoteReference" ? "footnote" : "endnote";
          const note = this.notes[kind].get(item.attrs["w:id"] ?? "");
          if (note) add({ type: "note", kind, blocks: this.within({}, () => trimNote(this.blocks(note, this.noteParts[kind]!))) });
          break;
        }
        case "w:commentReference": add(...this.commentMarks(item)); break;
        case "w:drawing": {
          for (const place of elements(item)) {
            const drawing = this.drawing(place, part);
            if (drawing) add(drawing);
          }
          break;
        }
        case "w:pict": case "w:object": {
          const shape = this.oldShape(item, part);
          if (shape) add(shape); else this.losses.add("objects");
          break;
        }
      }
    }
  }

  private drawing(place: XmlElement, part: Part): Inline | null {
    const size = child(place, "wp:extent")?.attrs;
    const width = twips(size?.cx) || 1440;
    const height = twips(size?.cy) || 1440;
    const float = place.name === "wp:anchor" ? anchor(place) : undefined;
    const data = child(child(place, "a:graphic"), "a:graphicData");
    const blip = descendants(data, "a:blip")[0];
    if (blip) {
      const image = this.image(part.relations.get(blip.attrs["r:embed"] ?? "")?.target);
      if (image) return { type: "image", image, width, height, alt: child(place, "wp:docPr")?.attrs.descr, float };
      this.losses.add("images");
      return null;
    }
    const content = descendants(data, "w:txbxContent")[0];
    if (content) {
      const shape = descendants(data, "wps:spPr")[0];
      const paint = (parent: XmlElement | undefined) => color(child(child(parent, "a:solidFill"), "a:srgbClr")?.attrs.val);
      const line = child(shape, "a:ln");
      return { type: "textbox", width, height, blocks: this.within({}, () => this.blocks(content, part)), float, background: paint(shape),
        border: child(line, "a:noFill") ? undefined : paint(line) ?? (line ? "000000" : undefined) };
    }
    this.losses.add(descendants(data, "c:chart").length ? "charts" : "objects");
    return null;
  }

  /** VML, as Word up to 2007 wrote it. */
  private oldShape(element: XmlElement, part: Part): Inline | null {
    const picture = descendants(element, "v:imagedata")[0];
    const shape = descendants(element, "v:shape")[0] ?? descendants(element, "v:rect")[0];
    const style = Object.fromEntries((shape?.attrs.style ?? "").split(";").map((item) => item.split(":").map((text) => text.trim())));
    const size = (value: string | undefined, byDefault: number) => {
      const match = /^([\d.]+)(pt|in|cm|mm|px)?$/.exec(value ?? "");
      return match ? Math.round(parseFloat(match[1]!) * ({ pt: 20, in: 1440, cm: 567, mm: 56.7, px: 15 } as Record<string, number>)[match[2] ?? "px"]!) : byDefault;
    };
    const width = size(style.width, 2880);
    const height = size(style.height, 1440);
    if (picture) {
      const image = this.image(part.relations.get(picture.attrs["r:id"] ?? "")?.target);
      return image && { type: "image", image, width, height };
    }
    const content = descendants(element, "w:txbxContent")[0];
    return content ? { type: "textbox", width, height, blocks: this.within({}, () => this.blocks(content, part)) } : null;
  }

  private image(path: string | undefined): ImageData | null {
    const bytes = path === undefined ? undefined : this.files[path];
    if (!bytes) return null;
    let image = this.images.get(path!);
    if (!image) {
      const extension = imageExtension(bytes) ?? path!.slice(path!.lastIndexOf(".") + 1).toLowerCase();
      this.images.set(path!, image = { bytes, extension });
    }
    return image;
  }

  // ---- Tables --------------------------------------------------------------

  private tableStyle(id: string | undefined, depth = 0): { borders?: Borders; margins?: Margins } {
    const style = this.tableStyles.get(id ?? "");
    if (!style || depth > 10) return {};
    const base = this.tableStyle(val(style, "w:basedOn"), depth + 1);
    const own = child(style, "w:tblPr");
    return { borders: { ...base.borders, ...borders(child(own, "w:tblBorders")) }, margins: { ...base.margins, ...margins(child(own, "w:tblCellMar")) } };
  }

  private table(element: XmlElement, part: Part): Table {
    const properties = child(element, "w:tblPr");
    const align = val(properties, "w:jc");
    const style = this.tableStyle(val(properties, "w:tblStyle") ?? this.plainTable);
    const edges = { ...style.borders, ...borders(child(properties, "w:tblBorders")) };
    const inside = { ...style.margins, ...margins(child(properties, "w:tblCellMar")) };
    const indent = number(child(properties, "w:tblInd")?.attrs["w:w"]);
    const table: Table = {
      type: "table", columns: elements(child(element, "w:tblGrid"), "w:gridCol").map((column) => number(column.attrs["w:w"]) ?? 1000),
      align: align === "center" ? "center" : align === "right" || align === "end" ? "right" : undefined,
      indent: this.indentsText && inside.left ? (indent ?? 0) - inside.left : indent,
      borders: Object.keys(edges).length ? edges : undefined, margins: Object.keys(inside).length ? inside : undefined, rows: [],
    };
    for (const row of this.unwrapped(element)) {
      if (row.name !== "w:tr") continue;
      const about = child(row, "w:trPr");
      const others = margins(child(child(row, "w:tblPrEx"), "w:tblCellMar"));
      const cells: Cell[] = [];
      for (const item of this.unwrapped(row)) {
        if (item.name !== "w:tc") continue;
        const own = child(item, "w:tcPr");
        const merge = child(own, "w:vMerge");
        const vertical = val(own, "w:vAlign");
        const beside = { ...others, ...margins(child(own, "w:tcMar")) };
        cells.push({
          span: Math.max(1, number(val(own, "w:gridSpan")) ?? 1),
          merge: merge ? (merge.attrs["w:val"] === "restart" ? "start" : "continue") : undefined,
          width: child(own, "w:tcW")?.attrs["w:type"] === "dxa" ? number(child(own, "w:tcW")?.attrs["w:w"]) : undefined,
          background: shade(own), borders: borders(child(own, "w:tcBorders")),
          align: vertical === "center" || vertical === "bottom" ? vertical : undefined,
          margins: Object.keys(beside).length ? beside : undefined,
          blocks: this.blocks(item, part),
        });
      }
      const [inserted, deleted] = [child(about, "w:ins"), child(about, "w:del")];
      if (cells.length) table.rows.push({ inserted: inserted && revision(inserted), deleted: deleted && revision(deleted), header: on(about, "w:tblHeader") || undefined, height: number(val(about, "w:trHeight")), cells });
    }
    const count = Math.max(1, ...table.rows.map((row) => row.cells.reduce((sum, cell) => sum + cell.span, 0)));
    while (table.columns.length < count) table.columns.push(1000);
    return table;
  }
}

function resolvePath(folder: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = folder.split("/").filter(Boolean);
  for (const step of target.split("/")) {
    if (step === "..") parts.pop();
    else if (step && step !== ".") parts.push(step);
  }
  return parts.join("/");
}

function fieldResult(code: string, out: Inline[], props: CharProps = {}): Inline[] {
  const name = code.trim().split(/\s+/)[0]?.toUpperCase();
  if (name === "PAGE" || name === "NUMPAGES") {
    const text = out.find((item) => item.type === "text");
    return [{ type: "field", kind: name, text: text?.type === "text" ? text.text : "1", props: text?.type === "text" ? text.props : props }];
  }
  const href = name === "HYPERLINK" ? /HYPERLINK\s+(?:\\\w\s+)*"([^"]+)"/i.exec(code)?.[1] : undefined;
  return href && !/^\s*HYPERLINK\s+\\l/i.test(code) ? [{ type: "link", href, children: out }] : out;
}

/** The space Word puts between the number and the text of a note. */
function trimNote(blocks: Block[]): Block[] {
  const first = blocks[0];
  const lead = first?.type === "paragraph" ? first.children[0] : undefined;
  if (lead?.type === "text") lead.text = lead.text.replace(/^\s+/, "");
  return blocks;
}

function anchor(place: XmlElement): Float {
  const [horizontal, vertical] = [child(place, "wp:positionH"), child(place, "wp:positionV")];
  const offset = (parent: XmlElement | undefined) => { const found = child(parent, "wp:posOffset"); return found ? twips(textOf(found)) : 0; };
  const fromX = horizontal?.attrs.relativeFrom;
  const fromY = vertical?.attrs.relativeFrom;
  return {
    x: offset(horizontal), y: offset(vertical),
    fromX: fromX === "page" ? "page" : fromX === "margin" || fromX === "leftMargin" ? "margin" : "column",
    fromY: fromY === "page" ? "page" : fromY === "margin" || fromY === "topMargin" ? "margin" : "paragraph",
    wrap: child(place, "wp:wrapNone") ? "none" : child(place, "wp:wrapTopAndBottom") ? "topAndBottom" : "square",
    behind: /^(1|true)$/.test(place.attrs.behindDoc ?? ""),
  };
}

function margins(element: XmlElement | undefined): Margins {
  const out: Margins = {};
  for (const [side, names] of [["top", ["w:top"]], ["left", ["w:left", "w:start"]], ["bottom", ["w:bottom"]], ["right", ["w:right", "w:end"]]] as const) {
    const found = names.map((name) => child(element, name)).find(Boolean);
    const type = found?.attrs["w:type"] ?? "dxa";
    if (found && (type === "dxa" || type === "nil")) out[side] = type === "nil" ? 0 : number(found.attrs["w:w"]) ?? 0;
  }
  return out;
}

function borders(element: XmlElement | undefined): Borders | undefined {
  if (!element) return undefined;
  const out: Borders = {};
  const names = { top: ["w:top"], left: ["w:left", "w:start"], bottom: ["w:bottom"], right: ["w:right", "w:end"], insideH: ["w:insideH"], insideV: ["w:insideV"] };
  for (const [side, options] of Object.entries(names) as [keyof Borders, string[]][]) {
    const found = options.map((name) => child(element, name)).find(Boolean);
    if (!found) continue;
    const style = found.attrs["w:val"] ?? "single";
    const border: Border = { style: style === "nil" ? "none" : style, size: number(found.attrs["w:sz"]) ?? 4, color: color(found.attrs["w:color"]) ?? "auto" };
    out[side] = border;
  }
  return Object.keys(out).length ? out : undefined;
}

