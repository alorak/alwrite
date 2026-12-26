// The document model as OpenDocument text.

import { imageExtension, zip } from "./bytes";
import type {
  Block, Border, Borders, CharProps, DocModel, ImageData, Inline, ListDef, Paragraph, ParaProps, Revision, Section, Style, Table, Tracked,
} from "./model";
import { AUTO_DISTANCE, SIDES, sameRevision } from "./model";
import { escapeXml, tag } from "./xml";

const URN = "urn:oasis:names:tc:opendocument:xmlns:";
const NS = {
  "xmlns:office": `${URN}office:1.0`, "xmlns:style": `${URN}style:1.0`, "xmlns:text": `${URN}text:1.0`, "xmlns:table": `${URN}table:1.0`,
  "xmlns:draw": `${URN}drawing:1.0`, "xmlns:fo": `${URN}xsl-fo-compatible:1.0`, "xmlns:svg": `${URN}svg-compatible:1.0`,
  "xmlns:xlink": "http://www.w3.org/1999/xlink", "xmlns:dc": "http://purl.org/dc/elements/1.1/", "xmlns:meta": `${URN}meta:1.0`,
  "xmlns:loext": "urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0", "office:version": "1.3",
};
const MIME = "application/vnd.oasis.opendocument.text";
const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';
const TYPES: Record<string, string> = { png: "image/png", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp", tiff: "image/tiff",
  svg: "image/svg+xml", wmf: "image/x-wmf", emf: "image/x-emf" };
const NUMBERS: Record<string, string> = { decimal: "1", decimalZero: "1", lowerRoman: "i", upperRoman: "I", lowerLetter: "a", upperLetter: "A" };
const LINES: Record<string, string> = { double: "double", triple: "double", dotted: "dotted", dashed: "dashed", dashSmallGap: "fine-dashed",
  dotDash: "dash-dot", dotDotDash: "dash-dot-dot", threeDEngrave: "groove", threeDEmboss: "ridge", inset: "inset", outset: "outset" };
const UNDERLINES: Record<string, string> = { dotted: "dotted", dottedHeavy: "dotted", dash: "dash", dashedHeavy: "dash", dashLong: "long-dash",
  dotDash: "dot-dash", dashDotHeavy: "dot-dash", dotDotDash: "dot-dot-dash", dashDotDotHeavy: "dot-dot-dash", wave: "wave", wavyHeavy: "wave", wavyDouble: "wave" };

/** Text, or one of the marks that say where a change is. */
type Piece = Inline | { type: "mark"; xml: string };
type Line = Omit<Paragraph, "children"> & { children: Piece[] };

const cm = (twips: number) => `${+(twips / 1440 * 2.54).toFixed(4)}cm`;
const some = (attrs: Record<string, unknown>) => Object.values(attrs).some((value) => value !== undefined);

export function writeOdt(model: DocModel): Uint8Array {
  return new OdtWriter(model).write();
}

/** Automatic styles: equal formatting shares one entry. */
class Automatic {
  private readonly names = new Map<string, string>();
  readonly out: string[] = [];
  constructor(private readonly mark: string) {}
  name(prefix: string, build: (name: string) => string): string {
    const key = build("");
    let name = this.names.get(key);
    if (!name) {
      name = `${this.mark}${prefix}${this.names.size + 1}`;
      this.names.set(key, name);
      this.out.push(build(name));
    }
    return name;
  }
}

class OdtWriter {
  private readonly files: [string, string | Uint8Array, boolean?][] = [];
  private readonly images = new Map<Uint8Array, string>();
  private readonly fonts = new Set<string>();
  private readonly content = new Automatic("");
  /** Headers and footers live in another file with styles of its own. */
  private readonly pages = new Automatic("M");
  private styles = this.content;
  private readonly styleById: Map<string, Style>;
  private readonly usedLists = new Set<number>();
  private counter = 0;

  constructor(private readonly model: DocModel) {
    this.styleById = new Map(model.styles.map((style) => [style.id, style]));
  }

  write(): Uint8Array {
    const { sections, title, author } = this.model;
    const masters: string[] = [];
    const layouts: string[] = [];
    const body = sections.map((section, i) => {
      this.styles = this.pages;
      const name = i ? `Page${i + 1}` : "Standard";
      // Only the page of the section before can go on; anything else is a new one.
      const continued = i > 0 && section.start === "continuous";
      if (!continued) {
        layouts.push(this.layout(section, `L${i + 1}`));
        masters.push(this.master(section, name, `L${i + 1}`));
      }
      this.styles = this.content;
      const text = this.blocks(this.numberedBlocks(section, i), i && !continued ? name : undefined);
      if (section.columns < 2 || sections.length === 1) return text;
      const style = this.styles.name("Sect", (id) => tag("style:style", { "style:name": id, "style:family": "section" },
        tag("style:section-properties", { "text:dont-balance-text-columns": false }, columns(section))));
      return tag("text:section", { "text:style-name": style, "text:name": `Section${i + 1}` }, text);
    }).join("");

    const commonStyles = this.commonStyles();
    const lists = this.model.lists.filter((list) => this.usedLists.has(list.id)).map((list) => this.listStyle(list)).join("");
    const faces = tag("office:font-face-decls", null, ...[...this.fonts].map((font) => tag("style:font-face", {
      "style:name": font, "svg:font-family": /[^\w-]/.test(font) ? `'${font.replace(/'/g, "")}'` : font,
      "style:font-family-generic": this.model.fontFamilies?.[font],
    })));
    this.files.push(["content.xml", HEAD + tag("office:document-content", NS, faces,
      tag("office:automatic-styles", null, ...this.content.out), tag("office:body", null, tag("office:text", null, this.trackedChanges(this.model.tracking), body)))]);
    this.files.push(["styles.xml", HEAD + tag("office:document-styles", NS, faces, tag("office:styles", null, commonStyles, lists, NOTES, this.lineNumbers()),
      tag("office:automatic-styles", null, ...layouts, ...this.pages.out), tag("office:master-styles", null, ...masters))]);
    this.files.push(["meta.xml", HEAD + tag("office:document-meta", NS, tag("office:meta", null, tag("meta:generator", null, "alwrite"),
      title && tag("dc:title", null, escapeXml(title)), author && tag("meta:initial-creator", null, escapeXml(author))))]);
    const manifest = HEAD + tag("manifest:manifest", { "xmlns:manifest": `${URN}manifest:1.0`, "manifest:version": "1.3" },
      tag("manifest:file-entry", { "manifest:full-path": "/", "manifest:version": "1.3", "manifest:media-type": MIME }),
      ...this.files.map(([name]) => tag("manifest:file-entry", {
        "manifest:full-path": name, "manifest:media-type": name.endsWith(".xml") ? "text/xml" : TYPES[name.slice(name.lastIndexOf(".") + 1)] ?? "",
      })));
    // The type comes first and uncompressed, so that other programs can recognise the file.
    return zip([["mimetype", MIME, true], ...this.files, ["META-INF/manifest.xml", manifest]]);
  }

  // ---- Styles --------------------------------------------------------------

  private styleName(id: string): string {
    const style = this.styleById.get(id);
    if (!style) return id;
    if (style.isDefault) return "Standard";
    const heading = /^heading ([1-9])$/i.exec(style.name)?.[1];
    if (heading) return `Heading_20_${heading}`;
    return [...style.name].map((char) => /[\p{L}\p{N}-]/u.test(char) ? char : `_${char.codePointAt(0)!.toString(16).padStart(2, "0")}_`).join("");
  }

  private commonStyles(): string {
    const { defaults, language } = this.model;
    const [lang, country] = (language ?? "").split("-");
    const text = this.textProps(defaults, lang && country ? { "fo:language": lang, "fo:country": country } : {});
    const own = this.model.styles.map((style) => tag("style:style", {
      "style:name": this.styleName(style.id), "style:display-name": style.isDefault ? undefined : display(style.name),
      "style:family": style.type === "character" ? "text" : "paragraph",
      "style:parent-style-name": style.basedOn && this.styleById.get(style.basedOn)?.type === style.type ? this.styleName(style.basedOn) : undefined,
      "style:next-style-name": style.type === "paragraph" && style.next && this.styleById.has(style.next) ? this.styleName(style.next) : undefined,
      "style:default-outline-level": style.para.outline === undefined ? undefined : style.para.outline + 1,
      "style:list-style-name": style.para.list ? this.listName(style.para.list) : undefined,
      "style:class": "text",
    }, style.type === "paragraph" && this.paraProps(style.para), this.textProps(style.char)));
    if (!this.model.styles.some((style) => style.isDefault)) {
      own.unshift(tag("style:style", { "style:name": "Standard", "style:family": "paragraph", "style:class": "text" }));
    }
    return tag("style:default-style", { "style:family": "paragraph" },
      tag("style:paragraph-properties", { "style:tab-stop-distance": "1.25cm" }), text) + own.join("");
  }

  private textProps(props: CharProps, extra: Record<string, string | undefined> = {}): string {
    if (props.font) this.fonts.add(props.font);
    const size = props.size && `${props.size / 2}pt`;
    const attrs = {
      ...extra,
      "style:font-name": props.font, "style:font-name-asian": props.font, "style:font-name-complex": props.font,
      "fo:font-size": size, "style:font-size-asian": size, "style:font-size-complex": size,
      "fo:font-weight": props.bold === undefined ? undefined : props.bold ? "bold" : "normal",
      "fo:font-style": props.italic === undefined ? undefined : props.italic ? "italic" : "normal",
      "style:text-underline-style": props.underline && (props.underline === "none" ? "none" : UNDERLINES[props.underline] ?? "solid"),
      "style:text-underline-type": props.underline === "double" || props.underline === "wavyDouble" ? "double" : undefined,
      "style:text-underline-width": props.underline && props.underline !== "none" ? (/heavy|thick/i.test(props.underline) ? "bold" : "auto") : undefined,
      "style:text-underline-color": props.underline && props.underline !== "none" ? "font-color" : undefined,
      "style:text-line-through-style": props.strike === undefined ? undefined : props.strike ? "solid" : "none",
      "fo:color": props.color && props.color !== "auto" ? `#${props.color.toLowerCase()}` : undefined,
      "style:use-window-font-color": props.color === "auto" ? "true" : undefined,
      "fo:background-color": props.background && `#${props.background.toLowerCase()}`,
      "style:text-position": props.vertical === "super" ? "super 58%" : props.vertical === "sub" ? "sub 58%" : undefined,
      "fo:text-transform": props.caps === undefined ? undefined : props.caps ? "uppercase" : "none",
      "fo:font-variant": props.smallCaps === undefined ? undefined : props.smallCaps ? "small-caps" : "normal",
      "style:text-outline": props.outline,
      "fo:text-shadow": props.shadow === undefined ? undefined : props.shadow ? "1pt 1pt" : "none",
      "style:font-relief": props.emboss ? "embossed" : props.imprint ? "engraved" : props.emboss === undefined && props.imprint === undefined ? undefined : "none",
      "text:display": props.hidden === undefined ? undefined : props.hidden ? "none" : "true",
    };
    return some(attrs) ? tag("style:text-properties", attrs) : "";
  }

  private paraProps(props: ParaProps, extra: Record<string, string | undefined> = {}): string {
    const attrs = {
      "fo:text-align": props.align && ({ left: "start", center: "center", right: "end", justify: "justify" } as const)[props.align],
      "fo:margin-left": length(props.left), "fo:margin-right": length(props.right), "fo:text-indent": length(props.firstLine),
      "fo:margin-top": length(props.before), "fo:margin-bottom": length(props.after),
      "fo:line-height": props.line === undefined || props.lineRule === "atLeast" ? undefined
        : props.lineRule === "exact" ? cm(props.line) : `${Math.round(props.line / 2.4)}%`,
      "style:line-height-at-least": props.line !== undefined && props.lineRule === "atLeast" ? cm(props.line) : undefined,
      "fo:keep-with-next": props.keepNext === undefined ? undefined : props.keepNext ? "always" : "auto",
      "fo:keep-together": props.keepLines === undefined ? undefined : props.keepLines ? "always" : "auto",
      "fo:break-before": props.pageBreakBefore === undefined ? undefined : props.pageBreakBefore ? "page" : "auto",
      "style:contextual-spacing": props.contextualSpacing,
      "text:number-lines": props.unnumbered === undefined ? props.countFrom && true : !props.unnumbered, "text:line-number": props.countFrom,
      "fo:background-color": props.background && `#${props.background.toLowerCase()}`,
      ...borderAttrs(props.borders),
      ...extra,
    };
    const tabs = props.tabs?.length ? tag("style:tab-stops", null, ...props.tabs.map((stop) => tag("style:tab-stop", {
      "style:position": cm(stop.position - (props.left ?? 0)),
      "style:type": stop.align === "left" ? undefined : stop.align === "decimal" ? "char" : stop.align,
      "style:char": stop.align === "decimal" ? "," : undefined,
      "style:leader-style": stop.leader && ({ dot: "dotted", hyphen: "dash", underscore: "solid" } as const)[stop.leader],
      "style:leader-text": stop.leader && ({ dot: ".", hyphen: "-", underscore: "_" } as const)[stop.leader],
    }))) : "";
    return some(attrs) || tabs ? tag("style:paragraph-properties", attrs, tabs) : "";
  }

  private listName(id: number): string {
    this.usedLists.add(id);
    return `WWNum${id}`;
  }

  private listStyle(list: ListDef): string {
    return tag("text:list-style", { "style:name": `WWNum${list.id}` }, ...list.levels.map((level, i) => {
      const place = tag("style:list-level-properties", { "text:list-level-position-and-space-mode": "label-alignment" },
        tag("style:list-level-label-alignment", { "text:label-followed-by": "listtab", "text:list-tab-stop-position": cm(level.left),
          "fo:text-indent": cm(-level.hanging), "fo:margin-left": cm(level.left) }));
      if (level.format === "bullet") {
        if (level.font) this.fonts.add(level.font);
        return tag("text:list-level-style-bullet", { "text:level": i + 1, "text:bullet-char": level.text || "•" }, place,
          level.font && tag("style:text-properties", { "style:font-name": level.font }));
      }
      const parts = /^(.*?)%[1-9](?:.*%[1-9])?(.*)$/s.exec(level.text);
      return tag("text:list-level-style-number", {
        "text:level": i + 1, "style:num-format": parts ? NUMBERS[level.format] ?? (level.format === "none" ? "" : "1") : "",
        "style:num-prefix": (parts ? parts[1] : level.text) || undefined, "style:num-suffix": parts?.[2] || undefined,
        "text:display-levels": Math.max(1, level.text.match(/%[1-9]/g)?.length ?? 1), "text:start-value": level.start,
      }, place);
    }));
  }

  // ---- Line numbers --------------------------------------------------------

  /** There is one setting for the whole document. */
  private lineNumbers(): string {
    const lines = this.model.sections.find((section) => section.lineNumbers)?.lineNumbers;
    return lines ? tag("text:linenumbering-configuration", {
      "text:number-lines": true, "text:offset": cm(lines.distance ?? AUTO_DISTANCE), "style:num-format": "1", "text:number-position": "left",
      "text:increment": lines.every, "text:restart-on-page": lines.restart === "newPage", "text:count-empty-lines": true, "text:count-in-text-boxes": false,
    }) : "";
  }

  /** What differs between the sections is said by their paragraphs. */
  private numberedBlocks({ blocks, lineNumbers }: Section, index: number): Block[] {
    if (!this.model.sections.some((section) => section.lineNumbers)) return blocks;
    let from = lineNumbers && (lineNumbers.first > 1 || (index && lineNumbers.restart === "newSection")) ? lineNumbers.first : 0;
    return blocks.map((block) => {
      if (block.type !== "paragraph") return block;
      if (!lineNumbers) return { ...block, props: { ...block.props, unnumbered: true } };
      if (!from || block.props.unnumbered) return block;
      const first = { ...block, props: { ...block.props, countFrom: from } };
      from = 0;
      return first;
    });
  }

  // ---- Pages ---------------------------------------------------------------

  private layout(section: Section, name: string): string {
    // In Word the header lies inside the margin, here it takes space from the text.
    const side = (area: "header" | "footer") => {
      const used = section[area].default || section[area].first || section[area].even;
      const margin = area === "header" ? section.top : section.bottom;
      const edge = Math.min(margin, section[`${area}Distance`]);
      return used ? { margin: edge, style: tag(`style:${area}-style`, null, tag("style:header-footer-properties", {
        "fo:min-height": cm(Math.max(0, margin - edge)), [area === "header" ? "fo:margin-bottom" : "fo:margin-top"]: "0cm", "style:dynamic-spacing": true,
      })) } : { margin, style: "" };
    };
    const [header, footer] = [side("header"), side("footer")];
    // The margin ends at the border here, and what is left up to the text is padding.
    const margins = { top: header.margin, bottom: footer.margin, left: section.left, right: section.right };
    const { lines, gap } = section.border ?? { lines: {}, gap: {} };
    const padding: Record<string, string> = {};
    for (const side of SIDES) {
      if (!lines[side]) continue;
      const outside = Math.min(margins[side], gap[side] ?? 0);
      padding[`fo:padding-${side}`] = cm(margins[side] - outside);
      margins[side] = outside;
    }
    return tag("style:page-layout", { "style:name": name },
      tag("style:page-layout-properties", {
        "fo:page-width": cm(section.width), "fo:page-height": cm(section.height),
        "style:print-orientation": section.width > section.height ? "landscape" : "portrait",
        ...Object.fromEntries(SIDES.map((side) => [`fo:margin-${side}`, cm(margins[side])])), ...(section.border && borderAttrs(lines)), ...padding,
      }, this.model.sections.length === 1 && section.columns > 1 && columns(section)), header.style, footer.style);
  }

  private master(section: Section, name: string, layout: string): string {
    const write = (name: string, blocks: Block[]) => {
      const outer = this.regions;
      this.regions = [];
      const text = this.blocks(blocks) || tag("text:p");
      const out = tag(name, null, this.trackedChanges(), text);
      this.regions = outer;
      return out;
    };
    const area = (kind: "header" | "footer") => {
      const { default: usual, first, even } = section[kind];
      if (!usual && !first && !even) return "";
      return write(`style:${kind}`, usual ?? []) + (even ? write(`style:${kind}-left`, even) : "")
        + (first ? write(`style:${kind}-first`, first) : "");
    };
    return tag("style:master-page", { "style:name": name, "style:page-layout-name": layout }, area("header"), area("footer"));
  }

  // ---- Blocks --------------------------------------------------------------

  /** `master`: the page style that the first block switches to. */
  private blocks(blocks: Block[], master?: string): string {
    let out = "";
    let page = master;
    let open: { id: string; revision: Revision } | undefined; // The insertion that the text is in.
    for (let i = 0; i < blocks.length; i++) {
      const first = blocks[i]!;
      if (first.type === "table") { out += this.table(first, page); page = undefined; continue; }
      const pieces: Piece[] = [];
      let gone: { change: Tracked; lines: Paragraph[] } | undefined; // Deleted text that is being collected.
      const finish = () => {
        if (gone) pieces.push({ type: "mark", xml: tag("text:change", { "text:change-id": this.region(gone.change, gone.lines) }) });
        gone = undefined;
      };
      const insertion = (revision: Revision | undefined) => {
        if (sameRevision(open?.revision, revision)) return;
        finish();
        if (open) pieces.push({ type: "mark", xml: tag("text:change-end", { "text:change-id": open.id }) });
        open = revision && { id: this.region({ inserted: revision }), revision };
        if (open) pieces.push({ type: "mark", xml: tag("text:change-start", { "text:change-id": open.id }) });
      };
      const collect = (change: Tracked, line: Paragraph) => {
        if (gone && !(sameRevision(gone.change.deleted, change.deleted) && sameRevision(gone.change.inserted, change.inserted))) finish();
        gone ??= { change, lines: [{ ...line, children: [] }] };
        return gone.lines;
      };
      let block = first;
      for (;;) {
        for (const item of block.children.flatMap(splitLink)) {
          const inner = item.type === "link" ? item.children[0] ?? {} : item;
          if (item.type !== "comment") insertion(inner.inserted);
          if (inner.deleted) collect(inner, block).at(-1)!.children.push(item);
          else { finish(); pieces.push(item); }
        }
        // Without its end, the text of a paragraph belongs to the next one.
        const next: Block | undefined = blocks[i + 1];
        const goesOn = next?.type === "paragraph";
        if (goesOn && (block.inserted || block.deleted)) insertion(block.inserted);
        if (!goesOn || !block.deleted) {
          if (!block.inserted || !goesOn) insertion(undefined);
          break;
        }
        const lines = collect(block, block);
        Object.assign(lines.at(-1)!, { style: block.style, props: block.props });
        lines.push({ ...next, children: [] });
        block = next;
        i++;
      }
      finish();
      out += this.line({ ...block, children: pieces }, page);
      page = undefined;
    }
    return out;
  }

  private regions: string[] = [];

  private trackedChanges(on?: boolean): string {
    return this.regions.length || on ? tag("text:tracked-changes", { "text:track-changes": on ?? false }, ...this.regions) : "";
  }

  /** Describes a change; the text only has marks with its number. */
  private region({ inserted, deleted }: Tracked, lines: Paragraph[] = []): string {
    const id = `ct${++this.counter}`;
    const about = (revision: Revision) => tag("office:change-info", null, tag("dc:creator", null, escapeXml(revision.author)),
      tag("dc:date", null, revision.date ?? "1970-01-01T00:00:00"));
    const text = lines.map((line) => this.line({ ...line, inserted: undefined, deleted: undefined,
      children: line.children.map((item) => item.type === "link" ? item : { ...item, inserted: undefined, deleted: undefined }) })).join("");
    this.regions.push(tag("text:changed-region", { "xml:id": id, "text:id": id },
      deleted && tag("text:deletion", null, about(deleted), text), inserted && tag("text:insertion", null, about(inserted))));
    return id;
  }

  private line(block: Line, page?: string): string {
    const place = this.listOf(block);
    return place ? this.listItem(block, place, page) : this.paragraph(block, page);
  }

  private comment(id: number): string {
    const comment = this.model.comments?.find((item) => item.id === id);
    if (!comment) return "";
    const parent = this.model.comments!.some((item) => item.id === comment.parent) ? comment.parent : undefined;
    return tag("office:annotation", { "office:name": `comment${id}`, "loext:resolved": comment.resolved,
      "loext:parent-name": parent === undefined ? undefined : `comment${parent}` },
    tag("dc:creator", null, escapeXml(comment.author)), comment.date && tag("dc:date", null, comment.date),
    comment.initials && tag("meta:creator-initials", null, escapeXml(comment.initials)), this.blocks(comment.blocks) || tag("text:p"));
  }

  private listOf(block: Line): { list: ListDef; level: number } | null {
    let { list, level } = block.props;
    for (let style = this.styleById.get(block.style ?? ""), guard = 0; style && guard < 20; guard++) {
      list ??= style.para.list;
      level ??= style.para.level;
      style = this.styleById.get(style.basedOn ?? "");
    }
    const definition = list ? this.model.lists.find((item) => item.id === list) : undefined;
    return definition ? { list: definition, level: Math.min(level ?? 0, 8) } : null;
  }

  private readonly lastList = new Map<string, string>();
  private readonly startedLists = new Set<number>();

  /** Every item is a list that continues the last one, so that text in between does not restart it. */
  private listItem(block: Line, { list, level }: { list: ListDef; level: number }, page?: string): string {
    const group = list.group ?? `#${list.id}`;
    const fresh = !this.startedLists.has(list.id);
    this.startedLists.add(list.id);
    const restart = fresh && list.starts?.[level] !== undefined && this.lastList.has(group);
    const id = `list${++this.counter}`;
    const before = restart ? undefined : this.lastList.get(group);
    this.lastList.set(group, id);
    let out = this.paragraph(block, page);
    for (let i = level; i >= 0; i--) {
      out = tag("text:list-item", { "text:start-value": fresh && i === level ? list.starts?.[level] : undefined }, out);
      out = i ? tag("text:list", null, out) : tag("text:list", {
        "xml:id": id, "text:style-name": this.listName(list.id), "text:continue-list": before,
      }, out);
    }
    return out;
  }

  private paragraph(block: Line, page?: string): string {
    const { list: _list, level: _level, ...props } = block.props;
    const base = block.style && this.styleById.has(block.style) ? this.styleName(block.style) : "Standard";
    // A page break at the very start or end is a property of a paragraph here.
    const children = [...block.children];
    let extra: Record<string, string | undefined> = {};
    if (children[0]?.type === "break" && children[0].kind !== "line") {
      extra = { "fo:break-before": children[0].kind };
      children.shift();
    }
    const outline = this.outline(block);
    // An empty line is as high as its mark; other text has its own formatting.
    const mark = block.children.some((item) => item.type === "text") ? "" : this.textProps(block.mark ?? {});
    const format = this.paraProps(props, extra) + mark;
    const style = format || page ? this.styles.name("P", (name) => tag("style:style", {
      "style:name": name, "style:family": "paragraph", "style:parent-style-name": base, "style:master-page-name": page,
    }, format)) : base;
    // Breaks in the middle of the text split the paragraph.
    const at = children.findIndex((item) => item.type === "break" && item.kind !== "line");
    if (at >= 0) {
      const { before: _before, pageBreakBefore: _break, ...rest } = block.props;
      return this.paragraph({ ...block, props: { ...block.props, ...(extra["fo:break-before"] ? { pageBreakBefore: true } : {}) }, children: children.slice(0, at) }, page)
        + (at === children.length - 1 && !children.slice(at + 1).length ? this.breakAfter(block)
          : this.paragraph({ ...block, props: { ...rest, list: 0, pageBreakBefore: true, firstLine: 0 }, children: children.slice(at + 1) }));
    }
    const text = this.inlines(children);
    return outline === undefined ? tag("text:p", { "text:style-name": style }, text)
      : tag("text:h", { "text:style-name": style, "text:outline-level": outline + 1 }, text);
  }

  private breakAfter(block: Line): string {
    return this.paragraph({ type: "paragraph", style: block.style, props: { pageBreakBefore: true, before: 0, after: 0 }, children: [] });
  }

  private outline(block: Line): number | undefined {
    if (block.props.outline !== undefined) return block.props.outline;
    for (let style = this.styleById.get(block.style ?? ""), guard = 0; style && guard < 20; guard++) {
      if (style.para.outline !== undefined) return style.para.outline;
      style = this.styleById.get(style.basedOn ?? "");
    }
    return undefined;
  }

  private table(table: Table, page?: string): string {
    const total = table.columns.reduce((sum, width) => sum + width, 0);
    const style = this.styles.name("Table", (name) => tag("style:style", { "style:name": name, "style:family": "table", "style:master-page-name": page },
      tag("style:table-properties", { "style:width": cm(total), "table:align": table.align ?? "left", "fo:margin-left": table.align && table.align !== "left" ? undefined : cm(table.indent ?? 0),
        "table:border-model": "collapsing" })));
    const columnTags = table.columns.map((width) => tag("table:table-column", {
      "table:style-name": this.styles.name("Col", (name) => tag("style:style", { "style:name": name, "style:family": "table-column" },
        tag("style:table-column-properties", { "style:column-width": cm(width) }))),
    }));
    let head = "";
    let rows = "";
    table.rows.forEach((row, y) => {
      let column = 0;
      const cells = row.cells.map((cell, x) => {
        const start = column;
        column += cell.span;
        const covered = tag("table:covered-table-cell").repeat(cell.span - 1);
        if (cell.merge === "continue") return tag("table:covered-table-cell") + covered;
        const down = cell.merge === "start" ? mergedRows(table, y, start) : 1;
        const { top, left, bottom, right, insideH, insideV } = table.borders ?? {};
        const edges: Borders = {
          top: cell.borders?.top ?? (y ? insideH : top), left: cell.borders?.left ?? (x ? insideV : left),
          bottom: cell.borders?.bottom ?? (y + down < table.rows.length ? insideH : bottom),
          right: cell.borders?.right ?? (x < row.cells.length - 1 ? insideV : right),
        };
        const inside = { ...table.margins, ...cell.margins };
        const cellStyle = this.styles.name("Cell", (name) => tag("style:style", { "style:name": name, "style:family": "table-cell" },
          tag("style:table-cell-properties", { ...Object.fromEntries(SIDES.map((side) => [`fo:padding-${side}`, cm(inside[side] ?? 0)])),
            "fo:background-color": cell.background && `#${cell.background.toLowerCase()}`,
            "style:vertical-align": cell.align === "center" ? "middle" : cell.align, ...borderAttrs(edges) })));
        return tag("table:table-cell", { "table:style-name": cellStyle, "table:number-columns-spanned": cell.span > 1 ? cell.span : undefined,
          "table:number-rows-spanned": down > 1 ? down : undefined, "office:value-type": "string" }, this.blocks(cell.blocks) || tag("text:p")) + covered;
      });
      const rowStyle = row.height ? this.styles.name("Row", (name) => tag("style:style", { "style:name": name, "style:family": "table-row" },
        tag("style:table-row-properties", { "style:min-row-height": cm(row.height!) }))) : undefined;
      const out = tag("table:table-row", { "table:style-name": rowStyle }, ...cells);
      if (row.header && !rows) head += out; else rows += out;
    });
    return tag("table:table", { "table:name": `Table${++this.counter}`, "table:style-name": style }, ...columnTags,
      head && tag("table:table-header-rows", null, head), rows);
  }

  // ---- Text ----------------------------------------------------------------

  private inlines(items: Piece[]): string {
    let spaced = true; // A space at the start of a paragraph would be dropped, too.
    const plain = (text: string) => {
      let out = "";
      for (const part of text.split(/( +|\n|\t)/)) {
        if (!part) continue;
        if (part === "\n") { out += tag("text:line-break"); spaced = true; continue; }
        if (part === "\t") { out += tag("text:tab"); spaced = true; continue; }
        if (part[0] === " ") {
          const extra = spaced ? part.length : part.length - 1;
          if (!spaced) out += " ";
          if (extra) out += tag("text:s", { "text:c": extra > 1 ? extra : undefined });
          spaced = true;
          continue;
        }
        out += escapeXml(part);
        spaced = false;
      }
      return out;
    };
    const span = (props: CharProps | undefined, style: string | undefined, text: string) => {
      const format = props ? this.textProps(props) : "";
      const parent = style && this.styleById.get(style)?.type === "character" ? this.styleName(style) : undefined;
      if (!format && !parent) return text;
      const name = format ? this.styles.name("T", (id) => tag("style:style", { "style:name": id, "style:family": "text", "style:parent-style-name": parent }, format)) : parent;
      return tag("text:span", { "text:style-name": name }, text);
    };
    const write = (item: Piece): string => {
      switch (item.type) {
        case "mark": return item.xml;
        case "comment": return item.at === "start" ? this.comment(item.id) : tag("office:annotation-end", { "office:name": `comment${item.id}` });
        case "text": return span(item.props, item.style, plain(item.text));
        case "tab": spaced = true; return span(item.props, undefined, tag("text:tab"));
        case "break": spaced = true; return tag("text:line-break");
        case "field": spaced = false;
          return span(item.props, undefined, tag(item.kind === "PAGE" ? "text:page-number" : "text:page-count",
            item.kind === "PAGE" ? { "text:select-page": "current" } : null, escapeXml(item.text)));
        case "link": return tag("text:a", { "xlink:type": "simple", "xlink:href": item.href }, item.children.map(write).join(""));
        case "note": {
          spaced = false;
          const id = `note${++this.counter}`;
          return tag("text:note", { "text:id": id, "text:note-class": item.kind }, tag("text:note-citation", null, "1"),
            tag("text:note-body", null, this.blocks(item.blocks) || tag("text:p")));
        }
        case "image": case "textbox": spaced = false; return this.frame(item);
      }
    };
    return items.map(write).join("");
  }

  private frame(item: Extract<Inline, { type: "image" | "textbox" }>): string {
    const { float } = item;
    const box = item.type === "textbox" ? item : undefined;
    const style = this.styles.name("fr", (name) => tag("style:style", { "style:name": name, "style:family": "graphic" },
      tag("style:graphic-properties", {
        "style:vertical-pos": float ? "from-top" : "top", "style:vertical-rel": float ? ({ page: "page", margin: "page-content", paragraph: "paragraph" } as const)[float.fromY] : "baseline",
        "style:horizontal-pos": float ? "from-left" : undefined,
        "style:horizontal-rel": float && ({ page: "page", margin: "page-content", column: "paragraph" } as const)[float.fromX],
        "style:wrap": float && ({ square: "parallel", topAndBottom: "none", none: "run-through" } as const)[float.wrap],
        "style:run-through": float?.wrap === "none" ? (float.behind ? "background" : "foreground") : undefined,
        "fo:background-color": box ? (box.background ? `#${box.background.toLowerCase()}` : "transparent") : undefined,
        "fo:border": box?.border ? `0.026cm solid #${box.border.toLowerCase()}` : "none", "fo:padding": box ? "0.15cm" : "0cm",
      })));
    const attrs = { "draw:style-name": style, "draw:name": `Frame${++this.counter}`, "text:anchor-type": float ? "char" : "as-char",
      "svg:x": float && cm(float.x), "svg:y": float && cm(float.y), "svg:width": cm(item.width), "draw:z-index": this.counter };
    if (item.type === "textbox") {
      return tag("draw:frame", attrs, tag("draw:text-box", { "fo:min-height": cm(item.height) }, this.blocks(item.blocks) || tag("text:p")));
    }
    const href = this.image(item.image);
    return href ? tag("draw:frame", { ...attrs, "svg:height": cm(item.height) },
      tag("draw:image", { "xlink:href": href, "xlink:type": "simple", "xlink:show": "embed", "xlink:actuate": "onLoad" }),
      item.alt && tag("svg:desc", null, escapeXml(item.alt))) : "";
  }

  private image(image: ImageData): string | null {
    const known = this.images.get(image.bytes);
    if (known) return known;
    const extension = imageExtension(image.bytes) ?? image.extension;
    if (!TYPES[extension]) return null;
    const name = `Pictures/image${this.images.size + 1}.${extension}`;
    this.images.set(image.bytes, name);
    this.files.push([name, image.bytes, extension === "png" || extension === "jpeg"]);
    return name;
  }
}

/** Raised numbers, both in the text and in front of the notes. */
const NOTES = tag("style:style", { "style:name": "Note_20_anchor", "style:display-name": "Note anchor", "style:family": "text" },
  tag("style:text-properties", { "style:text-position": "super 58%" }))
  + ["footnote", "endnote"].map((kind) => tag("text:notes-configuration", { "text:note-class": kind,
    "text:citation-style-name": "Note_20_anchor", "text:citation-body-style-name": "Note_20_anchor", "style:num-format": kind === "endnote" ? "i" : "1",
    "text:start-value": 0, ...(kind === "footnote" ? { "text:footnotes-position": "page", "text:start-numbering-at": "document" } : {}) })).join("");

/** Every part of a link with a change of its own as a link of its own. */
function splitLink(item: Inline): Inline[] {
  if (item.type !== "link") return [item];
  const parts: Extract<Inline, { type: "link" }>[] = [];
  for (const inner of item.children) {
    const [last, before] = [parts.at(-1), parts.at(-1)?.children[0]];
    if (last && sameRevision(before!.inserted, inner.inserted) && sameRevision(before!.deleted, inner.deleted)) last.children.push(inner);
    else parts.push({ ...item, children: [inner] });
  }
  return parts;
}

const length = (value: number | undefined) => value === undefined ? undefined : cm(value);
const display = (name: string) => { const heading = /^heading ([1-9])$/i.exec(name)?.[1]; return heading ? `Heading ${heading}` : name; };

const columns = (section: Section) => tag("style:columns", { "fo:column-count": section.columns, "fo:column-gap": cm(section.columnGap) },
  section.columnLine && tag("style:column-sep", { "style:width": "0.018cm", "style:color": "#000000", "style:height": "100%", "style:style": "solid" }));

function borderAttrs(borders: Borders | undefined): Record<string, string | undefined> {
  const write = (border: Border | undefined) => {
    if (!border) return undefined;
    if (border.style === "none") return "none";
    const style = LINES[border.style] ?? "solid";
    const points = (Math.max(2, border.size) / 8) * (style === "double" ? 3 : 1);
    return `${+points.toFixed(2)}pt ${style} #${border.color === "auto" ? "000000" : border.color.toLowerCase()}`;
  };
  return { "fo:border-top": write(borders?.top), "fo:border-left": write(borders?.left), "fo:border-bottom": write(borders?.bottom), "fo:border-right": write(borders?.right) };
}

/** How many rows a cell that starts at this grid column goes down. */
function mergedRows(table: Table, from: number, column: number): number {
  let count = 1;
  for (let y = from + 1; y < table.rows.length; y++) {
    let at = 0;
    const below = table.rows[y]!.cells.find((cell) => { const here = at === column; at += cell.span; return here; });
    if (below?.merge !== "continue") break;
    count++;
  }
  return count;
}
