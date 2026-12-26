// OpenDocument text to the document model.

import { imageExtension } from "./bytes";
import {
  A4, FormatError, SIDES, emptySection, localTime, type Block, type Border, type Borders, type Cell, type CharProps, type Comment, type DocModel,
  type Float, type ImageData, type Inline, type ListDef, type ListLevel, type Paragraph, type ParaProps, type Revision, type Section,
  type Style, type Table, type Tracked, type LineNumbers, AUTO_DISTANCE, shareMargins,
} from "./model";
import { child, descendants, elements, isElement, parseXml, textOf, type XmlElement } from "./xml";

type Attrs = Record<string, string>;
interface OdtStyle { name: string; family: string; parent?: string; automatic: boolean; element: XmlElement; props: Record<string, Attrs> }
interface Change { inserted?: Revision; deleted?: Revision; content?: XmlElement }
interface ListState { style: string; id: number; level: number; pending: boolean }

const UNITS: Record<string, number> = { in: 1440, cm: 1440 / 2.54, mm: 144 / 2.54, pt: 20, pc: 240, px: 15, "": 15 };

/** A length in twips. */
export function length(value: string | undefined): number | undefined {
  const match = /^(-?[\d.]+)\s*([a-z]*)$/.exec(value ?? "");
  const unit = match && UNITS[match[2]!];
  return unit ? Math.round(parseFloat(match![1]!) * unit) : undefined;
}
const percent = (value: string | undefined) => value?.endsWith("%") ? parseFloat(value) / 100 : undefined;
const hex = (value: string | undefined) => /^#[0-9a-f]{6}$/i.test(value ?? "") ? value!.slice(1).toUpperCase() : undefined;

const NUMBERS: Record<string, string> = { 1: "decimal", i: "lowerRoman", I: "upperRoman", a: "lowerLetter", A: "upperLetter", "": "none" };
const LINES: Record<string, string> = { solid: "single", double: "double", dotted: "dotted", dashed: "dashed", "fine-dashed": "dashSmallGap",
  "dash-dot": "dotDash", "dash-dot-dot": "dotDotDash", groove: "threeDEngrave", ridge: "threeDEmboss", inset: "inset", outset: "outset", none: "none", hidden: "none" };
const UNDERLINES: Record<string, string> = { solid: "single", dotted: "dotted", dash: "dash", "long-dash": "dashLong", "dot-dash": "dotDash",
  "dot-dot-dash": "dotDotDash", wave: "wave" };

export function readOdt(files: Record<string, Uint8Array>): DocModel {
  const content = files["content.xml"];
  if (!content) throw new FormatError("damaged", "content.xml is missing");
  return new OdtReader(files, parseXml(content)).read();
}

class OdtReader {
  /** Automatic styles of styles.xml, for headers and footers, are apart from those of content.xml. */
  private readonly contentStyles = new Map<string, OdtStyle>();
  private readonly pageStyles = new Map<string, OdtStyle>();
  private styles = this.contentStyles;
  private readonly defaults: Record<string, Record<string, Attrs>> = {};
  private readonly fontFaces = new Map<string, string>();
  private readonly families: NonNullable<DocModel["fontFamilies"]> = {};
  private readonly listStyles = new Map<string, XmlElement>();
  private readonly pageListStyles = new Map<string, XmlElement>();
  private readonly layouts = new Map<string, XmlElement>();
  private readonly masters = new Map<string, XmlElement>();
  private readonly lists: ListDef[] = [];
  private readonly listById = new Map<string, number>();
  private readonly lastListOfStyle = new Map<string, number>();
  private readonly losses: DocModel["losses"] = new Set();
  private readonly images = new Map<string, ImageData>();
  private readonly sections: Section[] = [];
  private outline?: XmlElement;
  private outlineList?: number;
  private readonly styleDocument?: XmlElement;

  constructor(private readonly files: Record<string, Uint8Array>, private readonly content: XmlElement) {
    if (files["styles.xml"]) this.styleDocument = parseXml(files["styles.xml"]);
    // A flat or minimal file may carry everything in one part.
    for (const [document, own, lists] of [
      [this.styleDocument, this.pageStyles, this.pageListStyles], [content, this.contentStyles, this.listStyles],
    ] as const) {
      if (!document) continue;
      for (const face of elements(child(document, "office:font-face-decls"), "style:font-face")) {
        const family = (face.attrs["svg:font-family"] ?? "").split(",")[0]!.trim().replace(/^['"]|['"]$/g, "");
        this.fontFaces.set(face.attrs["style:name"] ?? "", family);
        const kind = face.attrs["style:font-family-generic"];
        if (kind === "roman" || kind === "swiss" || kind === "modern" || kind === "script" || kind === "decorative") this.families[family] = kind;
      }
      for (const [group, automatic] of [["office:styles", false], ["office:automatic-styles", true]] as const) {
        for (const element of elements(child(document, group))) {
          const name = element.attrs["style:name"] ?? "";
          if (element.name === "style:style") {
            const style: OdtStyle = { name, family: element.attrs["style:family"] ?? "", parent: element.attrs["style:parent-style-name"],
              automatic, element, props: properties(element) };
            const key = `${style.family}/${name}`;
            if (automatic) own.set(key, style);
            else { this.pageStyles.set(key, style); this.contentStyles.set(key, style); }
          } else if (element.name === "style:default-style") {
            this.defaults[element.attrs["style:family"] ?? ""] = properties(element);
          } else if (element.name === "text:list-style") {
            if (automatic) lists.set(name, element);
            else { this.listStyles.set(name, element); this.pageListStyles.set(name, element); }
          } else if (element.name === "text:linenumbering-configuration") {
            const { attrs } = element;
            const distance = length(attrs["text:offset"]);
            if (attrs["text:number-lines"] !== "false") this.lines = { every: Math.max(1, Number(attrs["text:increment"]) || 1), first: 1, distance: distance === AUTO_DISTANCE ? undefined : distance, restart: attrs["text:restart-on-page"] === "true" ? "newPage" : "continuous" };
          } else if (element.name === "text:outline-style") {
            this.outline = element;
          } else if (element.name === "style:page-layout") {
            this.layouts.set(name, element);
          }
        }
      }
      for (const master of elements(child(document, "office:master-styles"), "style:master-page")) {
        this.masters.set(master.attrs["style:name"] ?? "", master);
      }
    }
  }

  read(): DocModel {
    const body = child(child(this.content, "office:body"), "office:text");
    if (!body) throw new FormatError("unknown", "not a text document");
    for (const end of descendants(body, "office:annotation-end")) this.commentEnds.add(end.attrs["office:name"] ?? "");
    this.startSection(this.masters.has("Standard") ? "Standard" : this.masters.keys().next().value);
    this.blocks(body, { lists: [], top: true }, (block) => this.sections[this.sections.length - 1]!.blocks.push(block));
    for (const section of this.sections) if (!section.blocks.length) section.blocks.push({ type: "paragraph", props: {}, children: [] });
    if (this.lines) for (const section of this.sections) this.numberLines(section, this.lines);
    for (const [comment, parent] of this.replies) comment.parent = this.commentNames.get(parent);
    const meta = this.files["meta.xml"] ? child(parseXml(this.files["meta.xml"]), "office:meta") : undefined;
    const field = (name: string) => { const found = child(meta, name); return found ? textOf(found) : undefined; };
    const text = this.defaults.paragraph?.text ?? {};
    return {
      title: field("dc:title"), author: field("meta:initial-creator") ?? field("dc:creator"),
      language: text["fo:language"] && text["fo:country"] && text["fo:country"] !== "none" ? `${text["fo:language"]}-${text["fo:country"]}` : undefined,
      defaults: { font: "Liberation Serif", size: 24, ...this.charProps(text) },
      styles: this.exportStyles(), lists: this.lists, fontFamilies: this.families, sections: this.sections, comments: this.comments, tracking: this.tracking, losses: this.losses,
    };
  }

  /** One setting for the whole document; its sections differ in paragraphs that are left out or start again. */
  private numberLines(section: Section, lines: LineNumbers) {
    const paragraphs = section.blocks.filter((block) => block.type === "paragraph");
    const first = paragraphs.find((one) => !one.props.unnumbered)?.props.countFrom;
    if (paragraphs.length && paragraphs.every((one) => one.props.unnumbered)) for (const one of paragraphs) delete one.props.unnumbered;
    else section.lineNumbers = { ...lines, ...(first ? { first, restart: lines.restart === "newPage" ? lines.restart : "newSection" } : {}) };
    for (const one of paragraphs) delete one.props.countFrom;
  }

  // ---- Comments and changes --------------------------------------------------

  private lines: LineNumbers | undefined;
  private readonly comments: Comment[] = [];
  private readonly commentNames = new Map<string, number>();
  private readonly commentEnds = new Set<string>();
  /** Replies may come before what they reply to. */
  private readonly replies: [Comment, string][] = [];
  private readonly changes = new Map<string, Change>();
  private tracking = false;
  /** The change that the text being read is in. */
  private change: Tracked = {};
  /** Where a deleted end of a paragraph, or a deleted table, cuts the text of the one that is left. */
  private readonly cuts = new WeakMap<Inline, Block>();

  private readChanges(element: XmlElement) {
    // Without the attribute changes are tracked; only a document that has some says so, though.
    if (this.styles === this.contentStyles) this.tracking = element.attrs["text:track-changes"] !== "false";
    for (const region of elements(element, "text:changed-region")) {
      const change: Change = {};
      const about = (kind: XmlElement | undefined): Revision | undefined => {
        const info = child(kind, "office:change-info");
        return kind && { author: textOf(child(info, "dc:creator") ?? ""), date: localTime(textOf(child(info, "dc:date") ?? "")) };
      };
      const deletion = child(region, "text:deletion");
      change.inserted = about(child(region, "text:insertion"));
      change.deleted = about(deletion);
      change.content = deletion;
      this.changes.set(region.attrs["xml:id"] ?? region.attrs["text:id"] ?? "", change);
    }
  }

  private changeOf(mark: XmlElement): Change | undefined {
    return this.changes.get(mark.attrs["text:change-id"] ?? "");
  }

  /** Reads something with other changes than the text around it; what starts inside ends there, too. */
  private within<T>(change: Tracked, read: () => T): T {
    const [outer, space] = [this.change, this.endsWithSpace];
    this.change = change;
    try { return read(); } finally { this.change = outer; this.endsWithSpace = space; }
  }

  /** Deleted text stands apart from the rest, with the paragraphs it was in. */
  private deleted(mark: XmlElement): Block[] {
    const change = this.changeOf(mark);
    if (!change?.deleted || !change.content || this.change.deleted) return [];
    const blocks: Block[] = [];
    this.within({ inserted: change.inserted ?? this.change.inserted, deleted: change.deleted }, () => {
      this.blocks(change.content!, { lists: [], top: false }, (block) => blocks.push(block));
    });
    return blocks;
  }

  private startOrEnd(mark: XmlElement) {
    const { inserted } = this.changeOf(mark) ?? {};
    if (mark.name === "text:change-start") { if (inserted) this.change = { ...this.change, inserted }; }
    else if (inserted && this.change.inserted === inserted) this.change = { ...this.change, inserted: undefined };
  }

  private comment(element: XmlElement, out: Inline[]) {
    // Headers cannot have comments in Word.
    if (this.styles === this.pageStyles) { this.losses.add("comments"); return; }
    if (element.name === "office:annotation-end") {
      const id = this.commentNames.get(element.attrs["office:name"] ?? "");
      if (id !== undefined) out.push({ type: "comment", id, at: "end" });
      return;
    }
    const field = (name: string) => elements(element).find((item) => item.name.endsWith(name));
    // Newer additions have changing prefixes.
    const attribute = (name: string) => Object.entries(element.attrs).find(([key]) => key.endsWith(`:${name}`))?.[1];
    const blocks: Block[] = [];
    this.within({}, () => this.blocks(element, { lists: [], top: false }, (block) => blocks.push(block)));
    const comment: Comment = {
      id: this.comments.length, author: textOf(field("dc:creator") ?? ""), initials: textOf(field("-initials") ?? "") || undefined,
      date: localTime(textOf(field("dc:date") ?? "")),
      resolved: attribute("resolved") === "true" || undefined, blocks,
    };
    this.comments.push(comment);
    const parent = attribute("parent-name");
    if (parent) this.replies.push([comment, parent]);
    out.push({ type: "comment", id: comment.id, at: "start" });
    const name = element.attrs["office:name"] ?? "";
    if (name) this.commentNames.set(name, comment.id);
    if (!this.commentEnds.has(name)) out.push({ type: "comment", id: comment.id, at: "end" });
  }

  // ---- Styles --------------------------------------------------------------

  private find(family: string, name: string | undefined): OdtStyle | undefined {
    return name === undefined ? undefined : this.styles.get(`${family}/${name}`);
  }

  /** The common style an automatic one is based on, and the formatting on the way there. */
  private resolve(family: string, name: string | undefined): { style?: string; props: Record<string, Attrs>; list?: string; master?: string } {
    const props: Record<string, Attrs> = {};
    let list: string | undefined;
    let master: string | undefined;
    let style = this.find(family, name);
    for (let guard = 0; style?.automatic && guard < 20; guard++) {
      for (const [group, attrs] of Object.entries(style.props)) props[group] = { ...attrs, ...props[group] };
      list ??= style.element.attrs["style:list-style-name"];
      master ??= style.element.attrs["style:master-page-name"];
      style = this.find(family, style.parent);
    }
    for (let up = style, guard = 0; up && guard < 20; up = this.find(family, up.parent), guard++) {
      list ??= up.element.attrs["style:list-style-name"];
      master ??= up.element.attrs["style:master-page-name"];
    }
    return { style: style?.name, props, list, master };
  }

  private exportStyles(): Style[] {
    const styles: Style[] = [];
    const heading = (name: string) => /^Heading_20_([1-9])$/.exec(name)?.[1];
    for (const style of this.contentStyles.values()) {
      if (style.automatic || (style.family !== "paragraph" && style.family !== "text")) continue;
      const level = heading(style.name);
      const display = (style.element.attrs["style:display-name"] ?? style.name).replace(/_20_/g, " ");
      const para = this.paraProps(style.props.paragraph ?? {}, style.props.paragraphElement);
      const outline = level ? Number(level) - 1 : Number(style.element.attrs["style:default-outline-level"] || 0) - 1;
      styles.push({
        id: this.styleId(style.name, style.family), type: style.family === "text" ? "character" : "paragraph",
        name: level ? `heading ${level}` : style.name === "Standard" ? "Normal" : display,
        isDefault: style.name === "Standard" && style.family === "paragraph" || undefined,
        basedOn: style.parent && this.find(style.family, style.parent) ? this.styleId(style.parent, style.family) : undefined,
        next: style.element.attrs["style:next-style-name"] && this.find(style.family, style.element.attrs["style:next-style-name"])
          ? this.styleId(style.element.attrs["style:next-style-name"], style.family) : undefined,
        char: this.charProps(style.props.text ?? {}, style),
        para: style.family === "paragraph" ? { ...para, ...(outline >= 0 && outline < 9 ? { outline } : {}) } : {},
      });
    }
    return styles;
  }

  private styleId(name: string, family: string): string {
    if (name === "Standard" && family === "paragraph") return "Normal";
    const plain = name.replace(/_20_/g, "").replace(/_([0-9a-f]{2})_/g, "x$1").replace(/[^\p{L}\p{N}-]/gu, "");
    // Paragraph and character styles may share a name here, but not in Word.
    return family === "text" && this.contentStyles.has(`paragraph/${name}`) ? `${plain}Char` : plain || "Style";
  }

  /** `within`: the style whose size a relative font size refers to. */
  private charProps(attrs: Attrs, within?: OdtStyle): CharProps {
    const props: CharProps = {};
    const font = attrs["style:font-name"] !== undefined ? this.fontFaces.get(attrs["style:font-name"]) ?? attrs["style:font-name"]
      : attrs["fo:font-family"]?.split(",")[0]!.trim().replace(/^['"]|['"]$/g, "");
    if (font) props.font = font;
    const size = attrs["fo:font-size"];
    if (size) {
      const relative = percent(size);
      if (relative !== undefined) props.size = Math.round(relative * this.inheritedSize(within));
      else if (length(size)) props.size = Math.round(length(size)! / 10);
    }
    const weight = attrs["fo:font-weight"];
    if (weight) props.bold = weight === "bold" || Number(weight) >= 600;
    if (attrs["fo:font-style"]) props.italic = attrs["fo:font-style"] !== "normal";
    const underline = attrs["style:text-underline-style"];
    if (underline) {
      props.underline = underline === "none" ? "none" : attrs["style:text-underline-type"] === "double" ? "double"
        : attrs["style:text-underline-width"] === "bold" && underline === "solid" ? "thick" : UNDERLINES[underline] ?? "single";
    }
    const strike = attrs["style:text-line-through-style"] ?? attrs["style:text-line-through-type"];
    if (strike) props.strike = strike !== "none";
    if (attrs["style:use-window-font-color"] === "true") props.color = "auto";
    else if (hex(attrs["fo:color"])) props.color = hex(attrs["fo:color"]);
    if (hex(attrs["fo:background-color"])) props.background = hex(attrs["fo:background-color"]);
    const position = attrs["style:text-position"];
    if (position) {
      const shift = position.split(" ")[0]!;
      if (shift === "super" || parseFloat(shift) > 0) props.vertical = "super";
      else if (shift === "sub" || parseFloat(shift) < 0) props.vertical = "sub";
    }
    if (attrs["fo:text-transform"]) props.caps = attrs["fo:text-transform"] === "uppercase";
    if (attrs["fo:font-variant"]) props.smallCaps = attrs["fo:font-variant"] === "small-caps";
    if (attrs["style:text-outline"]) props.outline = attrs["style:text-outline"] === "true";
    if (attrs["fo:text-shadow"]) props.shadow = attrs["fo:text-shadow"] !== "none";
    const relief = attrs["style:font-relief"];
    if (relief) { props.emboss = relief === "embossed"; props.imprint = relief === "engraved"; }
    if (attrs["text:display"]) props.hidden = attrs["text:display"] === "none";
    return props;
  }

  private inheritedSize(style: OdtStyle | undefined): number {
    let factor = 1;
    for (let up = style && this.find(style.family, style.parent), guard = 0; up && guard < 20; up = this.find(up.family, up.parent), guard++) {
      const size = up.props.text?.["fo:font-size"];
      if (size && percent(size) !== undefined) factor *= percent(size)!;
      else if (length(size)) return (factor * length(size)!) / 10;
    }
    return (factor * (length(this.defaults.paragraph?.text?.["fo:font-size"]) ?? 240)) / 10;
  }

  private paraProps(attrs: Attrs, element?: unknown): ParaProps {
    const props: ParaProps = {};
    const align = attrs["fo:text-align"];
    if (align) props.align = align === "center" ? "center" : align === "end" || align === "right" ? "right" : align === "justify" ? "justify" : "left";
    const set = (key: "left" | "right" | "firstLine" | "before" | "after", name: string) => {
      const value = length(attrs[name] ?? (name.startsWith("fo:margin-") ? attrs["fo:margin"] : undefined));
      if (value !== undefined) props[key] = value;
    };
    set("left", "fo:margin-left"); set("right", "fo:margin-right"); set("firstLine", "fo:text-indent");
    set("before", "fo:margin-top"); set("after", "fo:margin-bottom");
    const line = attrs["fo:line-height"];
    if (percent(line) !== undefined) { props.line = Math.round(240 * percent(line)!); props.lineRule = "auto"; }
    else if (line === "normal") { props.line = 240; props.lineRule = "auto"; }
    else if (length(line)) { props.line = length(line); props.lineRule = "exact"; }
    else if (length(attrs["style:line-height-at-least"])) { props.line = length(attrs["style:line-height-at-least"]); props.lineRule = "atLeast"; }
    if (attrs["fo:keep-with-next"]) props.keepNext = attrs["fo:keep-with-next"] === "always";
    if (attrs["fo:keep-together"]) props.keepLines = attrs["fo:keep-together"] === "always";
    if (attrs["fo:break-before"]) props.pageBreakBefore = attrs["fo:break-before"] === "page";
    if (attrs["style:contextual-spacing"]) props.contextualSpacing = attrs["style:contextual-spacing"] === "true";
    if (this.lines) {
      if (attrs["text:number-lines"]) props.unnumbered = attrs["text:number-lines"] === "false";
      if (Number(attrs["text:line-number"]) > 0 && !props.unnumbered) props.countFrom = Number(attrs["text:line-number"]);
    }
    if (hex(attrs["fo:background-color"])) props.background = hex(attrs["fo:background-color"]);
    const edges = borders(attrs);
    if (edges) props.borders = edges;
    const stops = child(element as XmlElement | undefined, "style:tab-stops");
    if (stops) {
      props.tabs = elements(stops, "style:tab-stop").flatMap((stop) => {
        const position = length(stop.attrs["style:position"]);
        if (position === undefined) return [];
        const type = stop.attrs["style:type"];
        const leader = stop.attrs["style:leader-style"];
        return [{ position: position + (props.left ?? 0), align: type === "center" || type === "right" ? type : type === "char" ? "decimal" as const : "left" as const,
          leader: !leader || leader === "none" ? undefined : leader === "dotted" ? "dot" as const : leader === "dash" ? "hyphen" as const : "underscore" as const }];
      });
    }
    return props;
  }

  // ---- Pages ---------------------------------------------------------------

  private startSection(master: string | undefined) {
    const page = this.masters.get(master ?? "");
    const section: Section = emptySection();
    const layout = this.layouts.get(page?.attrs["style:page-layout-name"] ?? "");
    const attrs = child(layout, "style:page-layout-properties")?.attrs ?? {};
    const all = length(attrs["fo:margin"]);
    section.width = length(attrs["fo:page-width"]) ?? A4.width;
    section.height = length(attrs["fo:page-height"]) ?? A4.height;
    section.left = length(attrs["fo:margin-left"]) ?? all ?? 1134;
    section.right = length(attrs["fo:margin-right"]) ?? all ?? 1134;
    section.top = length(attrs["fo:margin-top"]) ?? all ?? 1134;
    section.bottom = length(attrs["fo:margin-bottom"]) ?? all ?? 1134;
    const edges = borders(attrs) ?? {};
    for (const side of SIDES) {
      const line = edges[side];
      if (line && line.style !== "none") {
        section.border ??= { lines: {}, gap: {} };
        section.border.lines[side] = line;
        section.border.gap[side] = section[side];
      }
      section[side] += length(attrs[`fo:padding-${side}`]) ?? length(attrs["fo:padding"]) ?? 0;
    }
    const columns = child(child(layout, "style:page-layout-properties"), "style:columns");
    section.columns = Math.max(1, Number(columns?.attrs["fo:column-count"] ?? 1));
    section.columnGap = length(columns?.attrs["fo:column-gap"]) ?? 0;
    if (section.columns > 1 && child(columns, "style:column-sep")) section.columnLine = true;
    if (page) {
      const outer = this.styles;
      this.styles = this.pageStyles;
      // The first page may have a master page of its own that leads to the regular one.
      for (const [area, name] of [["header", "style:header"], ["footer", "style:footer"]] as const) {
        const space = child(child(layout, `${name}-style`), "style:header-footer-properties")?.attrs;
        section[`${area}Distance`] = area === "header" ? section.top : section.bottom;
        for (const [kind, suffix] of [["default", ""], ["even", "-left"], ["first", "-first"]] as const) {
          const element = child(page, name + suffix);
          if (!element || element.attrs["style:display"] === "false") continue;
          const blocks: Block[] = [];
          this.blocks(element, { lists: [], top: false }, (block) => blocks.push(block));
          section[area][kind] = blocks;
        }
        if (section[area].default) {
          // Here the margin ends where the header starts; in Word it includes the header.
          const gap = length(space?.[area === "header" ? "fo:margin-bottom" : "fo:margin-top"]) ?? 283;
          const height = length(space?.["svg:height"] ?? space?.["fo:min-height"]) ?? 0;
          const lines = height && space?.["style:dynamic-spacing"] === "true" ? height : Math.max(height, 280 + gap);
          if (area === "header") section.top += lines; else section.bottom += lines;
        }
      }
      this.styles = outer;
    }
    this.sections.push(section);
    this.currentMaster = master;
  }

  private currentMaster?: string;

  /** A paragraph or table whose style names a master page starts a new section. */
  private pageChange(master: string | undefined, break_: boolean) {
    if (!master || !this.masters.has(master)) return;
    const current = this.sections[this.sections.length - 1]!;
    if (!current.blocks.length) {
      if (master === this.currentMaster) return;
      this.sections.pop();
    } else if (!break_ && master === this.currentMaster) return;
    this.startSection(master);
  }

  // ---- Blocks --------------------------------------------------------------

  private blocks(parent: XmlElement, context: { lists: ListState[]; top: boolean }, add: (block: Block) => void) {
    for (const element of elements(parent)) {
      switch (element.name) {
        case "text:p": case "text:h": this.paragraph(element, context, add); break;
        case "text:list": this.list(element, context, add); break;
        case "table:table": {
          const style = this.resolve("table", element.attrs["table:style-name"]);
          if (context.top) this.pageChange(style.master, true);
          add(this.table(element, style.props));
          break;
        }
        case "text:section": case "text:index-body": case "text:index-title": case "text:table-of-content": case "text:illustration-index":
        case "text:table-index": case "text:object-index": case "text:user-index": case "text:alphabetical-index": case "text:bibliography":
        case "text:numbered-paragraph":
          this.blocks(element, context, add);
          break;
        case "text:tracked-changes": this.readChanges(element); break;
        case "text:change-start": case "text:change-end": this.startOrEnd(element); break;
        case "text:change": {
          const blocks = this.deleted(element);
          const last = blocks[blocks.length - 1];
          if (last?.type === "paragraph" && !last.children.length) blocks.pop();
          for (const block of blocks) add(block.type === "paragraph" ? { ...block, deleted: this.changeOf(element)!.deleted } : block);
          break;
        }
        case "draw:frame": case "draw:custom-shape": case "draw:g": {
          const inlines = this.drawing(element);
          if (inlines.length) add({ type: "paragraph", props: {}, children: inlines });
          break;
        }
      }
    }
  }

  private list(element: XmlElement, context: { lists: ListState[]; top: boolean }, add: (block: Block) => void) {
    const outer = context.lists[context.lists.length - 1];
    const style = element.attrs["text:style-name"] ?? outer?.style ?? "";
    let id: number;
    if (outer && style === outer.style) {
      id = outer.id;
    } else {
      const continued = element.attrs["text:continue-list"];
      const before = continued ? this.listById.get(continued)
        : element.attrs["text:continue-numbering"] === "true" ? this.lastListOfStyle.get(style) : undefined;
      id = before ?? this.newList(style);
      this.lastListOfStyle.set(style, id);
    }
    if (element.attrs["xml:id"]) this.listById.set(element.attrs["xml:id"], id);
    const state: ListState = { style, id, level: outer ? outer.level + 1 : 0, pending: false };
    for (const item of elements(element)) {
      if (item.name !== "text:list-item" && item.name !== "text:list-header") continue;
      state.pending = item.name === "text:list-item";
      const start = item.attrs["text:start-value"];
      if (start) {
        // Lists cannot jump to a number in Word; a new one that starts there can.
        const definition = this.lists[state.id - 1]!;
        this.lists.push({ ...definition, id: this.lists.length + 1, starts: { ...definition.starts, [state.level]: Number(start) } });
        state.id = this.lists.length;
        this.lastListOfStyle.set(style, state.id);
      }
      this.blocks(item, { lists: [...context.lists, state], top: context.top }, add);
    }
  }

  private newList(style: string): number {
    const element = (this.styles === this.pageStyles ? this.pageListStyles : this.listStyles).get(style);
    const levels = this.levels(element);
    const id = this.lists.length + 1;
    const group = `${this.styles === this.pageStyles ? "page" : ""}/${style}`;
    this.lists.push({ id, levels, group, starts: Object.fromEntries(levels.map((level, i) => [i, level.start])) });
    return id;
  }

  private levels(element: XmlElement | undefined): ListLevel[] {
    const levels: ListLevel[] = Array.from({ length: 9 }, () => ({ format: "none", text: "", start: 1, left: 0, hanging: 0 }));
    for (const item of elements(element)) {
      const index = Number(item.attrs["text:level"]) - 1;
      const level = levels[index];
      if (!level) continue;
      if (item.name === "text:list-level-style-bullet" || item.name === "text:list-level-style-image") {
        level.format = "bullet";
        level.text = item.attrs["text:bullet-char"] ?? "•";
        const text = child(item, "style:text-properties")?.attrs ?? {};
        level.font = this.charProps(text).font;
        // LibreOffice's symbol font is not on other computers; these are plain characters.
        if (level.font === "OpenSymbol" || level.font === "StarSymbol") {
          const code = level.text.codePointAt(0)!;
          if (code >= 0xe000 && code < 0xf900) level.text = "•";
          delete level.font;
        }
      } else {
        const format = item.attrs["style:num-format"] ?? "";
        level.format = NUMBERS[format] ?? "decimal";
        const shown = Math.max(1, Number(item.attrs["text:display-levels"] ?? 1));
        const marks = Array.from({ length: shown }, (_, i) => `%${index + 2 - shown + i}`).join(".");
        level.text = `${item.attrs["style:num-prefix"] ?? ""}${format ? marks : ""}${item.attrs["style:num-suffix"] ?? ""}`;
        level.start = Number(item.attrs["text:start-value"] ?? 1);
      }
      const place = child(item, "style:list-level-properties");
      const label = child(place, "style:list-level-label-alignment")?.attrs;
      if (label) {
        level.left = length(label["fo:margin-left"]) ?? 0;
        level.hanging = -(length(label["fo:text-indent"]) ?? 0);
      } else {
        const width = length(place?.attrs["text:min-label-width"]) ?? 0;
        level.left = (length(place?.attrs["text:space-before"]) ?? 0) + width;
        level.hanging = width;
      }
    }
    return levels;
  }

  private paragraph(element: XmlElement, context: { lists: ListState[]; top: boolean }, add: (block: Block) => void) {
    const { style, props, master } = this.resolve("paragraph", element.attrs["text:style-name"]);
    if (context.top) this.pageChange(master, true);
    const para = this.paraProps(props.paragraph ?? {}, props.paragraphElement);
    const list = context.lists[context.lists.length - 1];
    if (list) {
      const level = this.lists[list.id - 1]?.levels[list.level];
      if (list.pending && level && level.format !== "none") {
        para.list = list.id;
        para.level = Math.min(list.level, 8);
      } else if (level && para.left === undefined) {
        para.left = level.left; // A further paragraph of the same item.
      }
      list.pending = false;
    } else if (element.name === "text:h" && this.outline) {
      const level = Math.min(9, Number(element.attrs["text:outline-level"] ?? 1)) - 1;
      this.outlineList ??= this.outlineNumbers();
      if (this.lists[this.outlineList - 1]?.levels[level]?.format !== "none" && element.attrs["text:is-list-header"] !== "true") {
        para.list = this.outlineList;
        para.level = level;
      }
    }
    // Text formatting of the paragraph style counts for every run without its own.
    const base = this.charProps(props.text ?? {}, this.find("paragraph", element.attrs["text:style-name"]));
    const block: Paragraph = { type: "paragraph", style: style && this.styleId(style, "paragraph"), props: para, children: [] };
    if (element.name === "text:h" && !/^Heading/.test(style ?? "")) para.outline = Math.min(9, Number(element.attrs["text:outline-level"] ?? 1)) - 1;
    this.inlines(element, base, undefined, block.children, true);
    if (Object.keys(base).length) block.mark = base;
    if (this.change.inserted) block.inserted = this.change.inserted;
    let from = 0;
    block.children.forEach((item, i) => {
      const cut = this.cuts.get(item);
      if (!cut) return;
      const before = block.children.slice(from, i);
      from = i + 1;
      if (cut.type === "paragraph") add({ ...cut, children: before });
      else { if (before.length) add({ ...block, children: before }); add(cut); }
    });
    block.children = block.children.slice(from);
    add(block);
    if (props.paragraph?.["fo:break-after"] === "page") add({ type: "paragraph", props: {}, children: [{ type: "break", kind: "page" }] });
  }

  private outlineNumbers(): number {
    const levels = this.levels(this.outline);
    this.lists.push({ id: this.lists.length + 1, levels });
    return this.lists.length;
  }

  private inlines(parent: XmlElement, props: CharProps, style: string | undefined, out: Inline[], first = false) {
    // Spaces at the start and repeated ones do not count; text:s stands for those that do.
    const text = (value: string) => {
      const last = out[out.length - 1];
      let clean = value.replace(/[ \t\r\n]+/g, " ");
      if (clean.startsWith(" ") && this.endsWithSpace) clean = clean.slice(1);
      if (!clean) return;
      this.endsWithSpace = clean.endsWith(" ");
      if (last?.type === "text" && last.props === props && last.style === style && this.same(last)) last.text += clean;
      else add({ type: "text", text: clean, props, style });
    };
    const add = (item: Inline) => { out.push({ ...this.change, ...item }); };
    if (first) this.endsWithSpace = true;
    for (const node of parent.children) {
      if (!isElement(node)) { text(node); continue; }
      switch (node.name) {
        case "text:span": {
          const own = this.resolve("text", node.attrs["text:style-name"]);
          this.inlines(node, { ...props, ...this.charProps(own.props.text ?? {}, this.find("text", node.attrs["text:style-name"])) },
            own.style ? this.styleId(own.style, "text") : style, out);
          break;
        }
        case "text:s": {
          const spaces = "\u0020".repeat(Math.min(1000, Number(node.attrs["text:c"] ?? 1)));
          const last = out[out.length - 1];
          if (last?.type === "text" && last.props === props && last.style === style && this.same(last)) last.text += spaces;
          else add({ type: "text", text: spaces, props, style });
          this.endsWithSpace = false;
          break;
        }
        case "text:tab": add({ type: "tab", props }); this.endsWithSpace = false; break;
        case "text:line-break": add({ type: "break", kind: "line" }); this.endsWithSpace = false; break;
        case "text:a": {
          const children: Inline[] = [];
          const visited = this.find("text", node.attrs["text:style-name"] ?? "Internet_20_link");
          this.inlines(node, props, visited && !visited.automatic ? this.styleId(visited.name, "text") : style, children);
          const href = node.attrs["xlink:href"] ?? "";
          if (/^[a-z][a-z0-9+.-]*:/i.test(href)) out.push({ type: "link", href, children });
          else out.push(...children);
          break;
        }
        case "text:page-number": add({ type: "field", kind: "PAGE", text: textOf(node), props }); this.endsWithSpace = false; break;
        case "text:page-count": add({ type: "field", kind: "NUMPAGES", text: textOf(node), props }); this.endsWithSpace = false; break;
        case "text:note": {
          const blocks: Block[] = [];
          const body = child(node, "text:note-body");
          if (body) this.within({}, () => this.blocks(body, { lists: [], top: false }, (block) => blocks.push(block)));
          add({ type: "note", kind: node.attrs["text:note-class"] === "endnote" ? "endnote" : "footnote", blocks });
          this.endsWithSpace = false;
          break;
        }
        case "office:annotation": case "office:annotation-end": this.comment(node, out); break;
        case "text:change-start": case "text:change-end": this.startOrEnd(node); break;
        case "text:change": {
          const blocks = this.deleted(node);
          blocks.forEach((block, i) => {
            if (block.type === "paragraph") out.push(...block.children);
            if (block.type === "paragraph" && i === blocks.length - 1) return;
            const cut: Inline = { type: "break", kind: "line", deleted: this.changeOf(node)!.deleted };
            out.push(cut);
            this.cuts.set(cut, block.type === "paragraph" ? { ...block, deleted: cut.deleted } : block);
          });
          break;
        }
        case "text:soft-page-break": case "text:bookmark": case "text:bookmark-start": case "text:bookmark-end":
        case "text:reference-mark-start": case "text:reference-mark-end":
          break;
        case "text:ruby": { const base = child(node, "text:ruby-base"); if (base) this.inlines(base, props, style, out); break; }
        case "draw:a": case "draw:frame": case "draw:custom-shape": case "draw:g": case "draw:line": case "draw:rect":
          this.drawing(node).forEach(add); this.endsWithSpace = false; break;
        // Everything else, such as dates and cross references, shows its last text.
        default: this.inlines(node, props, style, out);
      }
    }
  }

  private endsWithSpace = false;

  private same(item: Tracked): boolean {
    return item.inserted === this.change.inserted && item.deleted === this.change.deleted;
  }

  // ---- Pictures and text boxes ---------------------------------------------

  private drawing(element: XmlElement): Inline[] {
    if (element.name === "draw:a") return elements(element).flatMap((inner) => this.drawing(inner));
    if (element.name !== "draw:frame") { this.losses.add("objects"); return []; }
    const attrs = { ...this.resolve("graphic", element.attrs["draw:style-name"]).props.graphic };
    const common = this.find("graphic", element.attrs["draw:style-name"]);
    for (let up = common, guard = 0; up && guard < 20; up = this.find("graphic", up.parent), guard++) {
      Object.entries(up.props.graphic ?? {}).forEach(([key, value]) => { attrs[key] ??= value; });
    }
    const box = child(element, "draw:text-box");
    const width = length(element.attrs["svg:width"]) ?? length(element.attrs["fo:min-width"]) ?? 2880;
    const height = length(element.attrs["svg:height"]) ?? length(box?.attrs["fo:min-height"]) ?? 1440;
    const float = element.attrs["text:anchor-type"] === "as-char" ? undefined : this.float(element.attrs, attrs, width);
    if (box) {
      const blocks: Block[] = [];
      this.within({}, () => this.blocks(box, { lists: [], top: false }, (block) => blocks.push(block)));
      const frame = borders(attrs)?.top;
      return [{ type: "textbox", width, height, blocks, float, background: hex(attrs["fo:background-color"]), border: frame && frame.style !== "none" ? frame.color.replace("auto", "000000") : undefined }];
    }
    if (child(element, "draw:object") || child(element, "draw:object-ole")) {
      const math = descendants(child(element, "draw:object"), "math").length > 0 || !child(element, "draw:image");
      this.losses.add(math ? "equations" : "objects");
    }
    // Several versions of one picture may follow each other; take the first usable one.
    for (const picture of elements(element, "draw:image")) {
      const image = this.image(picture);
      if (image) return [{ type: "image", image, width, height, alt: textOf(child(element, "svg:desc") ?? child(element, "svg:title") ?? ""), float }];
    }
    this.losses.add("images");
    return [];
  }

  private image(picture: XmlElement): ImageData | null {
    const inline = child(picture, "office:binary-data");
    const href = (picture.attrs["xlink:href"] ?? "").replace(/^\.\//, "");
    const known = this.images.get(href);
    if (known && href) return known;
    const bytes = inline ? Uint8Array.from(atob(textOf(inline).replace(/\s/g, "")), (char) => char.charCodeAt(0)) : this.files[href];
    if (!bytes?.length) return null;
    const extension = imageExtension(bytes);
    if (!extension) return null;
    const image = { bytes, extension };
    if (href) this.images.set(href, image);
    return image;
  }

  private float(attrs: Attrs, style: Attrs, width: number): Float {
    const section = this.sections[this.sections.length - 1];
    const text = section ? section.width - section.left - section.right : 9000;
    const relX = style["style:horizontal-rel"] ?? "paragraph";
    const place = style["style:horizontal-pos"];
    const x = place === "right" ? text - width : place === "center" ? (text - width) / 2 : place === "left" ? 0 : length(attrs["svg:x"]) ?? 0;
    const wrap = style["style:wrap"];
    const through = wrap === "run-through";
    const relY = style["style:vertical-rel"] ?? "paragraph";
    return {
      x: Math.round(x), y: style["style:vertical-pos"] === "top" ? 0 : length(attrs["svg:y"]) ?? 0,
      fromX: relX === "page" ? "page" : relX.startsWith("page-") ? "margin" : "column",
      fromY: relY === "page" ? "page" : relY.startsWith("page-") ? "margin" : "paragraph",
      wrap: through ? "none" : wrap === "none" || !wrap ? "topAndBottom" : "square",
      behind: through && style["style:run-through"] === "background",
    };
  }

  // ---- Tables --------------------------------------------------------------

  private table(element: XmlElement, props: Record<string, Attrs>): Table {
    const columns: number[] = [];
    const relative: boolean[] = [];
    const addColumns = (parent: XmlElement) => {
      for (const item of elements(parent)) {
        if (item.name === "table:table-column") {
          const attrs = this.resolve("table-column", item.attrs["table:style-name"]).props["table-column"] ?? {};
          const width = length(attrs["style:column-width"]);
          const share = parseFloat(attrs["style:rel-column-width"] ?? "");
          for (let i = Math.min(200, Number(item.attrs["table:number-columns-repeated"] ?? 1)); i > 0; i--) {
            columns.push(width ?? (share || 1000));
            relative.push(width === undefined);
          }
        } else if (/^table:table-(header-)?columns$|^table:table-column-group$/.test(item.name)) addColumns(item);
      }
    };
    addColumns(element);
    const attrs = props.table ?? {};
    const section = this.sections[this.sections.length - 1];
    const available = section ? (section.width - section.left - section.right) / section.columns : 9000;
    const total = columns.reduce((sum, width) => sum + width, 0) || 1;
    if (relative.some(Boolean)) {
      const wanted = length(attrs["style:width"]) ?? available;
      columns.forEach((width, i) => { columns[i] = Math.round((width / total) * wanted); });
    }
    const align = attrs["table:align"];
    const table: Table = {
      type: "table", columns, align: align === "center" || align === "right" ? align : undefined,
      indent: align === "center" || align === "right" ? undefined : length(attrs["fo:margin-left"]) ?? 0, rows: [],
    };
    const cells = new Map<number, number>(); // Column of a cell that goes on below, and for how many rows.
    const addRow = (row: XmlElement, header: boolean) => {
      const rowProps = this.resolve("table-row", row.attrs["table:style-name"]).props["table-row"] ?? {};
      const out: Cell[] = [];
      let column = 0;
      for (const item of elements(row)) {
        const repeat = Math.min(200, Number(item.attrs["table:number-columns-repeated"] ?? 1));
        for (let i = 0; i < repeat; i++) {
          if (item.name === "table:covered-table-cell") {
            const left = cells.get(column);
            if (left) {
              const above = findCell(table.rows, column);
              out.push({ span: above?.span ?? 1, merge: "continue", borders: above?.borders, background: above?.background, margins: above?.margins, blocks: [{ type: "paragraph", props: {}, children: [] }] });
              if (left > 1) cells.set(column, left - 1); else cells.delete(column);
            }
            column++;
          } else if (item.name === "table:table-cell") {
            const style = this.resolve("table-cell", item.attrs["table:style-name"]).props["table-cell"] ?? {};
            const span = Math.max(1, Number(item.attrs["table:number-columns-spanned"] ?? 1));
            const down = Number(item.attrs["table:number-rows-spanned"] ?? 1);
            const blocks: Block[] = [];
            this.blocks(item, { lists: [], top: false }, (block) => blocks.push(block));
            const vertical = style["style:vertical-align"];
            out.push({
              span, merge: down > 1 ? "start" : undefined, background: hex(style["fo:background-color"]), borders: borders(style),
              margins: Object.fromEntries(SIDES.map((side) => [side, length(style[`fo:padding-${side}`]) ?? length(style["fo:padding"]) ?? 0])),
              align: vertical === "middle" ? "center" : vertical === "bottom" ? "bottom" : undefined,
              blocks: blocks.length ? blocks : [{ type: "paragraph", props: {}, children: [] }],
            });
            if (down > 1) cells.set(column, down - 1);
            column++;
          }
        }
      }
      if (out.length) table.rows.push({ header: header || undefined, height: length(rowProps["style:min-row-height"]) ?? length(rowProps["style:row-height"]), cells: out });
    };
    const addRows = (parent: XmlElement, header: boolean) => {
      for (const item of elements(parent)) {
        if (item.name === "table:table-row") {
          for (let i = Math.min(500, Number(item.attrs["table:number-rows-repeated"] ?? 1)); i > 0; i--) addRow(item, header);
        } else if (item.name === "table:table-header-rows") addRows(item, true);
        else if (item.name === "table:table-rows" || item.name === "table:table-row-group") addRows(item, header);
      }
    };
    addRows(element, false);
    shareMargins(table);
    return table;
  }
}

/** The cell of the last row that starts at a grid column. */
function findCell(rows: Table["rows"], column: number): Cell | undefined {
  let at = 0;
  for (const cell of rows[rows.length - 1]?.cells ?? []) {
    if (at === column) return cell;
    at += cell.span;
  }
  return undefined;
}

type Properties = Record<string, Attrs> & { paragraphElement?: Attrs };

function properties(style: XmlElement): Properties {
  const props: Properties = {};
  for (const element of elements(style)) {
    const group = /^style:(.+)-properties$/.exec(element.name)?.[1];
    if (!group) continue;
    props[group] = element.attrs;
    // Tab stops are children, so the element itself travels along.
    if (group === "paragraph") props.paragraphElement = element as unknown as Attrs;
  }
  return props;
}

function borders(attrs: Attrs): Borders | undefined {
  const out: Borders = {};
  for (const side of ["top", "left", "bottom", "right"] as const) {
    const border = parseBorder(attrs[`fo:border-${side}`] ?? attrs["fo:border"]);
    if (border) out[side] = border;
  }
  return Object.keys(out).length ? out : undefined;
}

function parseBorder(value: string | undefined): Border | undefined {
  if (!value) return undefined;
  if (value === "none") return { style: "none", size: 0, color: "auto" };
  const parts = value.split(/\s+/);
  const size = parts.map(length).find((width) => width !== undefined) ?? 10;
  const style = parts.map((part) => LINES[part]).find(Boolean) ?? "single";
  // Double lines are measured as a whole here, but as one line in Word.
  return { style, size: Math.max(2, Math.round((size / 20) * 8 / (style === "double" ? 3 : 1))), color: hex(parts.find((part) => part.startsWith("#"))) ?? "auto" };
}
