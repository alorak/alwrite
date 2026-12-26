// Word documents to the document model. The editor works on DOCX itself; this
// is only the way from there to OpenDocument.

import { imageExtension, unzip } from "./bytes";
import {
  FormatError, emptySection, type Block, type Border, type Borders, type Cell, type CharProps, type DocModel, type Float,
  type ImageData, type Inline, type ListDef, type ListLevel, type Paragraph, type ParaProps, type Section, type Style, type Table,
} from "./model";
import { child, descendants, elements, parseXml, textOf, type XmlElement } from "./xml";

type Relations = Map<string, { target: string; external: boolean }>;
interface Part { path: string; relations: Relations }
interface Field { code: string; result: boolean; out: Inline[] }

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
const twips = (emu: string | undefined) => Math.round((number(emu) ?? 0) / 635);

export function readDocx(bytes: Uint8Array): DocModel {
  return new DocxReader(unzip(bytes)).read();
}

class DocxReader {
  private readonly theme: Record<string, string> = {};
  private readonly tableStyles = new Map<string, XmlElement>();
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

    const sections: Section[] = [];
    let blocks: Block[] = [];
    const settings = related("settings");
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
      styles, lists: this.lists, sections, losses: this.losses,
    };
  }

  // ---- Properties ------------------------------------------------------------

  private styles(root: XmlElement | undefined, paraDefaults: XmlElement | undefined): Style[] {
    const styles: Style[] = [];
    const base = this.paraProps(paraDefaults);
    for (const element of elements(root, "w:style")) {
      const id = element.attrs["w:styleId"] ?? "";
      const type = element.attrs["w:type"];
      if (type === "table") this.tableStyles.set(id, element);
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
    const flags = { bold: "w:b", italic: "w:i", strike: "w:strike", caps: "w:caps", smallCaps: "w:smallCaps", hidden: "w:vanish" } as const;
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
    const flags = { keepNext: "w:keepNext", keepLines: "w:keepLines", pageBreakBefore: "w:pageBreakBefore", contextualSpacing: "w:contextualSpacing" } as const;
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
        case "w:ins": case "w:moveTo": this.losses.add("changes"); yield* this.unwrapped(element); break;
        case "w:del": case "w:moveFrom": this.losses.add("changes"); break;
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

  /** Paragraphs whose end was deleted: their text belongs to the next one. */
  private joins = new WeakSet<Paragraph>();

  private blocks(parent: XmlElement, part: Part): Block[] {
    const blocks: Block[] = [];
    for (const element of this.unwrapped(parent)) this.block(element, part, blocks);
    return blocks;
  }

  private block(element: XmlElement, part: Part, out: Block[]) {
    if (element.name === "w:p") {
      const paragraph = this.paragraph(element, part);
      const previous = out[out.length - 1];
      if (previous?.type === "paragraph" && this.joins.has(previous)) paragraph.children.unshift(...(out.pop() as Paragraph).children);
      const mark = child(child(element, "w:pPr"), "w:rPr");
      if (child(mark, "w:del") || child(mark, "w:moveFrom")) { this.joins.add(paragraph); this.losses.add("changes"); }
      out.push(paragraph);
    }
    else if (element.name === "w:tbl") out.push(this.table(element, part));
    else if (element.name === "w:altChunk") this.losses.add("objects");
  }

  private paragraph(element: XmlElement, part: Part): Paragraph {
    const properties = child(element, "w:pPr");
    const block: Paragraph = {
      type: "paragraph", style: val(properties, "w:pStyle") ?? this.defaultStyle, props: this.paraProps(properties), children: [],
    };
    const mark = this.charProps(child(properties, "w:rPr"));
    if (Object.keys(mark).length) block.mark = mark;
    this.inlines(element, part, block.children, { stack: [] });
    return block;
  }

  private inlines(parent: XmlElement, part: Part, out: Inline[], fields: { stack: Field[] }) {
    // While a field's code is read nothing shows; its result goes where the field ends up.
    const target = () => {
      const field = fields.stack[fields.stack.length - 1];
      return field ? (field.result ? field.out : null) : out;
    };
    for (const element of this.unwrapped(parent)) {
      switch (element.name) {
        case "w:r": this.run(element, part, fields, target); break;
        case "w:hyperlink": {
          const children: Inline[] = [];
          this.inlines(element, part, children, { stack: [] });
          const link = part.relations.get(element.attrs["r:id"] ?? "");
          if (link?.external) {
            const anchor = element.attrs["w:anchor"];
            target()?.push({ type: "link", href: anchor ? `${link.target}#${anchor}` : link.target, children });
          } else target()?.push(...children);
          break;
        }
        case "w:fldSimple": {
          const children: Inline[] = [];
          this.inlines(element, part, children, { stack: [] });
          target()?.push(...fieldResult(element.attrs["w:instr"] ?? "", children));
          break;
        }
        case "m:oMath": case "m:oMathPara": {
          this.losses.add("equations");
          const text = descendants(element, "m:t").map(textOf).join("");
          if (text) target()?.push({ type: "text", text, props: {} });
          break;
        }
        case "w:commentRangeStart": this.losses.add("comments"); break;
      }
    }
  }

  private run(element: XmlElement, part: Part, fields: { stack: Field[] }, target: () => Inline[] | null) {
    const properties = child(element, "w:rPr");
    const props = this.charProps(properties);
    const style = val(properties, "w:rStyle");
    const text = (value: string, own = props) => target()?.push({ type: "text", text: value, props: own, style });
    for (const item of this.unwrapped(element)) {
      switch (item.name) {
        case "w:t": text(textOf(item)); break;
        case "w:tab": case "w:ptab": target()?.push({ type: "tab", props }); break;
        case "w:br": case "w:cr": {
          const kind = item.attrs["w:type"];
          target()?.push({ type: "break", kind: kind === "page" || kind === "column" ? kind : "line" });
          break;
        }
        case "w:noBreakHyphen": text("\u2011"); break;
        case "w:softHyphen": text("\u00ad"); break;
        case "w:sym": text(String.fromCodePoint(parseInt(item.attrs["w:char"] ?? "20", 16) || 32), { ...props, font: item.attrs["w:font"] ?? props.font }); break;
        case "w:fldChar": {
          const type = item.attrs["w:fldCharType"];
          if (type === "begin") fields.stack.push({ code: "", result: false, out: [] });
          else if (type === "separate") { const field = fields.stack[fields.stack.length - 1]; if (field) field.result = true; }
          else if (type === "end") {
            const field = fields.stack.pop();
            if (field) (target() ?? []).push(...fieldResult(field.code, field.out, props));
          }
          break;
        }
        case "w:instrText": { const field = fields.stack[fields.stack.length - 1]; if (field) field.code += textOf(item); break; }
        case "w:footnoteReference": case "w:endnoteReference": {
          const kind = item.name === "w:footnoteReference" ? "footnote" : "endnote";
          const note = this.notes[kind].get(item.attrs["w:id"] ?? "");
          if (note) target()?.push({ type: "note", kind, blocks: trimNote(this.blocks(note, this.noteParts[kind]!)) });
          break;
        }
        case "w:commentReference": this.losses.add("comments"); break;
        case "w:drawing": {
          for (const place of elements(item)) {
            const drawing = this.drawing(place, part);
            if (drawing) target()?.push(drawing);
          }
          break;
        }
        case "w:pict": case "w:object": {
          const shape = this.oldShape(item, part);
          if (shape) target()?.push(shape); else this.losses.add("objects");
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
      return { type: "textbox", width, height, blocks: this.blocks(content, part), float, background: paint(shape),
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
    return content ? { type: "textbox", width, height, blocks: this.blocks(content, part) } : null;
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

  private tableStyle(id: string | undefined, depth = 0): { borders?: Borders; cell?: Borders; background?: string } {
    const style = this.tableStyles.get(id ?? "");
    if (!style || depth > 10) return {};
    const base = this.tableStyle(val(style, "w:basedOn"), depth + 1);
    return { borders: { ...base.borders, ...borders(child(child(style, "w:tblPr"), "w:tblBorders")) } };
  }

  private table(element: XmlElement, part: Part): Table {
    const properties = child(element, "w:tblPr");
    const align = val(properties, "w:jc");
    const edges = { ...this.tableStyle(val(properties, "w:tblStyle")).borders, ...borders(child(properties, "w:tblBorders")) };
    const table: Table = {
      type: "table", columns: elements(child(element, "w:tblGrid"), "w:gridCol").map((column) => number(column.attrs["w:w"]) ?? 1000),
      align: align === "center" ? "center" : align === "right" || align === "end" ? "right" : undefined,
      indent: number(child(properties, "w:tblInd")?.attrs["w:w"]), borders: Object.keys(edges).length ? edges : undefined, rows: [],
    };
    for (const row of this.unwrapped(element)) {
      if (row.name !== "w:tr") continue;
      const about = child(row, "w:trPr");
      const cells: Cell[] = [];
      for (const item of this.unwrapped(row)) {
        if (item.name !== "w:tc") continue;
        const own = child(item, "w:tcPr");
        const merge = child(own, "w:vMerge");
        const vertical = val(own, "w:vAlign");
        cells.push({
          span: Math.max(1, number(val(own, "w:gridSpan")) ?? 1),
          merge: merge ? (merge.attrs["w:val"] === "restart" ? "start" : "continue") : undefined,
          width: child(own, "w:tcW")?.attrs["w:type"] === "dxa" ? number(child(own, "w:tcW")?.attrs["w:w"]) : undefined,
          background: shade(own), borders: borders(child(own, "w:tcBorders")),
          align: vertical === "center" || vertical === "bottom" ? vertical : undefined,
          blocks: this.blocks(item, part),
        });
      }
      if (cells.length) table.rows.push({ header: on(about, "w:tblHeader") || undefined, height: number(val(about, "w:trHeight")), cells });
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

