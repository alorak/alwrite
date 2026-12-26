// The document model as a Word document (WordprocessingML).

import { imageExtension, zip } from "./bytes";
import type {
  Block, Border, Borders, CharProps, Comment, DocModel, Float, HeaderFooter, ImageData, Inline, ListDef, ListLevel, Margins, Paragraph,
  ParaProps, Revision, Section, Table, Tracked,
} from "./model";
import { SIDES, sameRevision, type PageBorder } from "./model";
import { XML_HEAD, escapeXml, tag } from "./xml";

const NS = {
  "xmlns:w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "xmlns:r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  "xmlns:wp": "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
  "xmlns:a": "http://schemas.openxmlformats.org/drawingml/2006/main",
  "xmlns:pic": "http://schemas.openxmlformats.org/drawingml/2006/picture",
  "xmlns:mc": "http://schemas.openxmlformats.org/markup-compatibility/2006",
  "xmlns:wps": "http://schemas.microsoft.com/office/word/2010/wordprocessingShape",
  "xmlns:w14": "http://schemas.microsoft.com/office/word/2010/wordml",
  "xmlns:w15": "http://schemas.microsoft.com/office/word/2012/wordml",
  "mc:Ignorable": "w14 w15",
};
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006/";
const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.";
const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp",
  tiff: "image/tiff", wmf: "image/x-wmf", emf: "image/x-emf", svg: "image/svg+xml" };

const emu = (twips: number) => Math.round(twips * 635);
const flag = (name: string, value: boolean | undefined) => value === undefined ? undefined
  : tag(name, value ? null : { "w:val": 0 });

export function writeDocx(model: DocModel): Uint8Array {
  return new DocxWriter(model).write();
}

/** One XML part and the relations that only count inside it. */
class Part {
  readonly relations: string[] = [];
  relate(type: string, target: string, external = false): string {
    const id = `rId${this.relations.length + 1}`;
    this.relations.push(tag("Relationship", { Id: id, Type: type.includes(":") ? type : REL + type, Target: target, TargetMode: external ? "External" : undefined }));
    return id;
  }
}

class DocxWriter {
  private readonly files: [string, string | Uint8Array, boolean?][] = [];
  private readonly types: [string, string][] = [];
  private readonly images = new Map<Uint8Array, string>();
  private readonly extensions = new Set<string>();
  private readonly notes = { footnote: [] as string[], endnote: [] as string[] };
  private readonly noteParts = { footnote: new Part(), endnote: new Part() };
  private shapeId = 0;
  private changeId = 0;
  /** Comments that the text refers to. Headers and footers cannot have any. */
  private readonly commented = new Set<number>();
  private inHeader = false;

  constructor(private readonly model: DocModel) {}

  write(): Uint8Array {
    const main = new Part();
    main.relate("styles", "styles.xml");
    main.relate("settings", "settings.xml");
    this.add("word/styles.xml", "styles", this.styles());
    const families = Object.entries(this.model.fontFamilies ?? {});
    if (families.length) {
      main.relate("fontTable", "fontTable.xml");
      this.add("word/fontTable.xml", "fontTable", tag("w:fonts", { "xmlns:w": NS["xmlns:w"] },
        ...families.map(([name, family]) => tag("w:font", { "w:name": name }, tag("w:family", { "w:val": family })))));
    }
    if (this.model.lists.length) {
      main.relate("numbering", "numbering.xml");
      this.add("word/numbering.xml", "numbering", this.numbering());
    }
    const body = this.model.sections.map((section, i) => {
      const last = i === this.model.sections.length - 1;
      const properties = this.section(section, i, main);
      if (last) return this.blocks(section.blocks, main, true) + properties;
      // The properties of all other sections belong to their last paragraph.
      const blocks = [...section.blocks];
      const end = blocks[blocks.length - 1]?.type === "paragraph" ? blocks.pop() as Paragraph : null;
      return this.blocks(blocks, main) + this.paragraph(end ?? { type: "paragraph", props: {}, children: [] }, main, properties);
    }).join("");
    for (const kind of ["footnote", "endnote"] as const) {
      if (!this.notes[kind].length) continue;
      main.relate(`${kind}s`, `${kind}s.xml`);
      const separator = (id: number, type: string, mark: string) => tag(`w:${kind}`, { "w:type": type, "w:id": id },
        tag("w:p", null, tag("w:r", null, tag(mark))));
      this.part(`word/${kind}s.xml`, `${kind}s`, tag(`w:${kind}s`, NS, separator(-1, "separator", "w:separator"),
        separator(0, "continuationSeparator", "w:continuationSeparator"), ...this.notes[kind]), this.noteParts[kind]);
    }
    this.comments(main);
    this.part("word/document.xml", "document.main", tag("w:document", NS, tag("w:body", null, body)), main);
    this.add("word/settings.xml", "settings", this.settings());

    const { title, author } = this.model;
    this.files.push(["docProps/core.xml", XML_HEAD + tag("cp:coreProperties", {
      "xmlns:cp": `${PACKAGE}metadata/core-properties`, "xmlns:dc": "http://purl.org/dc/elements/1.1/",
    }, title && tag("dc:title", null, text(title)), author && tag("dc:creator", null, text(author)))]);
    this.types.push(["/docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml"]);
    this.files.unshift(
      ["[Content_Types].xml", XML_HEAD + tag("Types", { xmlns: `${PACKAGE}content-types` },
        tag("Default", { Extension: "rels", ContentType: "application/vnd.openxmlformats-package.relationships+xml" }),
        tag("Default", { Extension: "xml", ContentType: "application/xml" }),
        ...[...this.extensions].map((extension) => tag("Default", { Extension: extension, ContentType: IMAGE_TYPES[extension] })),
        ...this.types.map(([name, type]) => tag("Override", { PartName: name, ContentType: type })))],
      ["_rels/.rels", XML_HEAD + tag("Relationships", { xmlns: `${PACKAGE}relationships` },
        tag("Relationship", { Id: "rId1", Type: `${REL}officeDocument`, Target: "word/document.xml" }),
        tag("Relationship", { Id: "rId2", Type: `${PACKAGE}relationships/metadata/core-properties`, Target: "docProps/core.xml" }))],
    );
    return zip(this.files);
  }

  private add(name: string, type: string, xml: string) {
    this.files.push([name, XML_HEAD + xml]);
    this.types.push([`/${name}`, `${WORD}${type}+xml`]);
  }

  private part(name: string, type: string, xml: string, part: Part) {
    this.add(name, type, xml);
    if (part.relations.length) {
      this.files.push([name.replace(/([^/]+)$/, "_rels/$1.rels"),
        XML_HEAD + tag("Relationships", { xmlns: `${PACKAGE}relationships` }, ...part.relations)]);
    }
  }

  // ---- Styles, lists, settings -----------------------------------------------

  private styles(): string {
    const { defaults, styles, language } = this.model;
    return tag("w:styles", { "xmlns:w": NS["xmlns:w"] },
      tag("w:docDefaults", null,
        tag("w:rPrDefault", null, tag("w:rPr", null, charProps(defaults) + (language ? tag("w:lang", { "w:val": language }) : ""))),
        tag("w:pPrDefault")),
      ...(styles.some((style) => style.isDefault) ? [] : [tag("w:style", { "w:type": "paragraph", "w:default": 1, "w:styleId": "Normal" },
        tag("w:name", { "w:val": "Normal" }), tag("w:qFormat"))]),
      ...styles.map((style) => tag("w:style", {
        "w:type": style.type, "w:default": style.isDefault ? 1 : undefined, "w:styleId": style.id,
      },
      tag("w:name", { "w:val": style.name }),
      style.basedOn && tag("w:basedOn", { "w:val": style.basedOn }),
      style.next && tag("w:next", { "w:val": style.next }),
      tag("w:qFormat"),
      optional("w:pPr", paraProps(style.para)),
      optional("w:rPr", charProps(style.char)))));
  }

  private numbering(): string {
    const shared = new Map<string, number>();
    const abstract: string[] = [];
    const numbers = this.model.lists.map((list) => {
      let id = list.group === undefined ? undefined : shared.get(list.group);
      if (id === undefined) {
        id = abstract.length;
        abstract.push(tag("w:abstractNum", { "w:abstractNumId": id }, tag("w:multiLevelType", { "w:val": "multilevel" }),
          ...list.levels.map((level, i) => listLevel(level, i))));
        if (list.group !== undefined) shared.set(list.group, id);
      }
      return numberInstance(list, id);
    });
    return tag("w:numbering", { "xmlns:w": NS["xmlns:w"] }, ...abstract, ...numbers);
  }

  private settings(): string {
    const even = this.model.sections.some((section) => section.header.even || section.footer.even);
    const separators = (kind: "footnote" | "endnote") => this.notes[kind].length > 0
      && tag(`w:${kind}Pr`, null, tag(`w:${kind}`, { "w:id": -1 }), tag(`w:${kind}`, { "w:id": 0 }));
    return tag("w:settings", { "xmlns:w": NS["xmlns:w"] }, this.model.tracking && tag("w:trackRevisions"), tag("w:defaultTabStop", { "w:val": 708 }), even && tag("w:evenAndOddHeaders"),
      separators("footnote"), separators("endnote"),
      tag("w:compat", null, tag("w:compatSetting", { "w:name": "compatibilityMode", "w:uri": "http://schemas.microsoft.com/office/word", "w:val": 15 })));
  }

  // ---- Sections ------------------------------------------------------------

  private section(section: Section, index: number, main: Part): string {
    const references: string[] = [];
    for (const area of ["header", "footer"] as const) {
      for (const kind of ["default", "first", "even"] as const satisfies (keyof HeaderFooter)[]) {
        let blocks = section[area][kind];
        // Without a reference Word repeats the one of the section before.
        if (!blocks && this.model.sections.slice(0, index).some((earlier) => earlier[area][kind])) blocks = [];
        if (!blocks) continue;
        const part = new Part();
        const name = `${area}${index + 1}${kind === "default" ? "" : kind}.xml`;
        this.inHeader = true;
        this.part(`word/${name}`, area, tag(area === "header" ? "w:hdr" : "w:ftr", NS, this.blocks(blocks, part, true)), part);
        this.inHeader = false;
        references.push(tag(`w:${area}Reference`, { "w:type": kind, "r:id": main.relate(area, name) }));
      }
    }
    const lines = section.lineNumbers;
    return tag("w:sectPr", null, ...references,
      tag("w:type", { "w:val": section.start }),
      tag("w:pgSz", { "w:w": section.width, "w:h": section.height, "w:orient": section.width > section.height ? "landscape" : undefined }),
      tag("w:pgMar", { "w:top": section.top, "w:right": section.right, "w:bottom": section.bottom, "w:left": section.left,
        "w:header": section.headerDistance, "w:footer": section.footerDistance, "w:gutter": 0 }),
      section.border && pageBorder(section, section.border),
      lines && tag("w:lnNumType", { "w:countBy": lines.every, "w:start": lines.first > 1 ? lines.first - 1 : undefined, "w:distance": lines.distance, "w:restart": lines.restart }),
      tag("w:cols", { "w:num": section.columns > 1 ? section.columns : undefined, "w:space": section.columnGap, "w:sep": section.columnLine ? 1 : undefined }),
      (section.header.first || section.footer.first) && tag("w:titlePg"));
  }

  // ---- Blocks --------------------------------------------------------------

  /** `closed`: the content must end with a paragraph, as in cells and headers. */
  private blocks(blocks: Block[], part: Part, closed = false): string {
    let out = "";
    let last = "";
    for (const block of blocks) {
      // Word would join two tables without a paragraph between them.
      if (block.type === "table" && last === "table") out += SPACER;
      out += block.type === "paragraph" ? this.paragraph(block, part) : this.table(block, part);
      last = block.type;
    }
    return closed && last !== "paragraph" ? out + (last ? SPACER : tag("w:p")) : out;
  }

  private paragraph(block: Paragraph, part: Part, section?: string): string {
    const properties = (block.style ? tag("w:pStyle", { "w:val": block.style }) : "") + paraProps(block.props)
      + optional("w:rPr", this.changes(block) + (block.mark ? charProps(block.mark) : "")) + (section ?? "");
    return tag("w:p", null, optional("w:pPr", properties), this.inlines(block.children, part));
  }

  private table(table: Table, part: Part): string {
    const total = table.columns.reduce((sum, width) => sum + width, 0);
    return tag("w:tbl", null,
      tag("w:tblPr", null,
        tag("w:tblW", { "w:w": Math.round(total), "w:type": "dxa" }),
        table.align && table.align !== "left" && tag("w:jc", { "w:val": table.align }),
        table.indent !== undefined && tag("w:tblInd", { "w:w": Math.round(table.indent), "w:type": "dxa" }),
        optional("w:tblBorders", borders(table.borders)),
        tag("w:tblLayout", { "w:type": "fixed" }),
        optional("w:tblCellMar", margins(table.margins))),
      tag("w:tblGrid", null, ...table.columns.map((width) => tag("w:gridCol", { "w:w": Math.round(width) }))),
      ...table.rows.map((row) => {
        let column = 0;
        return tag("w:tr", null,
          optional("w:trPr", (row.height ? tag("w:trHeight", { "w:val": row.height, "w:hRule": "atLeast" }) : "")
            + (row.header ? tag("w:tblHeader") : "") + this.changes(row)),
          ...row.cells.map((cell) => {
            const grid = table.columns.slice(column, column += cell.span).reduce((sum, width) => sum + width, 0);
            return tag("w:tc", null,
              tag("w:tcPr", null,
                tag("w:tcW", { "w:w": Math.round(cell.width ?? grid), "w:type": "dxa" }),
                cell.span > 1 && tag("w:gridSpan", { "w:val": cell.span }),
                cell.merge && tag("w:vMerge", { "w:val": cell.merge === "start" ? "restart" : "continue" }),
                optional("w:tcBorders", borders(cell.borders)),
                cell.background && shade(cell.background),
                optional("w:tcMar", margins(cell.margins)),
                cell.align && tag("w:vAlign", { "w:val": cell.align })),
              this.blocks(cell.blocks, part, true));
          }));
      }));
  }

  private inlines(items: Inline[], part: Part): string {
    let out = "";
    for (let i = 0; i < items.length;) {
      const { inserted, deleted, type } = items[i]!;
      let text = this.inline(items[i++]!, part);
      if (type === "link" || type === "comment" || (!inserted && !deleted)) { out += text; continue; }
      // Neighbours with the same change belong together.
      for (; i < items.length; i++) {
        const next = items[i]!;
        if (next.type === "link" || next.type === "comment" || !sameRevision(next.inserted, inserted) || !sameRevision(next.deleted, deleted)) break;
        text += this.inline(next, part);
      }
      if (deleted) text = tag("w:del", this.change(deleted), text);
      out += inserted ? tag("w:ins", this.change(inserted), text) : text;
    }
    return out;
  }

  private change(revision: Revision) {
    return { "w:id": 10000 + ++this.changeId, "w:author": revision.author, "w:date": revision.date && `${revision.date}Z` };
  }

  /** The change of something that has no text around which it could go. */
  private changes({ inserted, deleted }: Tracked): string {
    return (inserted ? tag("w:ins", this.change(inserted)) : "") + (deleted ? tag("w:del", this.change(deleted)) : "");
  }

  private comments(main: Part) {
    const comments = (this.model.comments ?? []).filter((comment) => this.commented.has(comment.id));
    if (!comments.length) return;
    const part = new Part();
    const paraId = (id: number) => (0x10000000 + id).toString(16).toUpperCase();
    const write = (comment: Comment) => {
      const body = this.blocks(comment.blocks, part, true);
      // The last paragraph stands for the whole comment, wherever others refer to it.
      const last = body.lastIndexOf("<w:p>") > body.lastIndexOf("<w:p/>") ? body.lastIndexOf("<w:p>") : body.lastIndexOf("<w:p/>");
      return tag("w:comment", { "w:id": comment.id, "w:author": comment.author, "w:date": comment.date && `${comment.date}Z`,
        "w:initials": comment.initials ?? initials(comment.author) },
      `${body.slice(0, last)}<w:p w14:paraId="${paraId(comment.id)}"${body.slice(last + 4)}`);
    };
    main.relate("comments", "comments.xml");
    this.part("word/comments.xml", "comments", tag("w:comments", NS, ...comments.map(write)), part);
    main.relate("http://schemas.microsoft.com/office/2011/relationships/commentsExtended", "commentsExtended.xml");
    this.add("word/commentsExtended.xml", "commentsExtended", tag("w15:commentsEx", NS, ...comments.map((comment) => tag("w15:commentEx", {
      "w15:paraId": paraId(comment.id), "w15:done": comment.resolved ? 1 : 0,
      "w15:paraIdParent": comment.parent !== undefined && this.commented.has(comment.parent) ? paraId(comment.parent) : undefined,
    }))));
  }

  private inline(item: Inline, part: Part): string {
    switch (item.type) {
      case "text":
        return run(item.text.split("\n").map(text).map((value) => value && tag(item.deleted ? "w:delText" : "w:t", { "xml:space": "preserve" }, value)).join(tag("w:br")),
          item.props, item.style);
      case "tab": return run(tag("w:tab"), item.props);
      case "break": return run(tag("w:br", { "w:type": item.kind === "line" ? undefined : item.kind }));
      case "field": {
        const mark = (type: string) => run(tag("w:fldChar", { "w:fldCharType": type }), item.props);
        return mark("begin") + run(tag(item.deleted ? "w:delInstrText" : "w:instrText", { "xml:space": "preserve" }, ` ${item.kind} `), item.props) + mark("separate")
          + run(tag(item.deleted ? "w:delText" : "w:t", null, text(item.text || "1")), item.props) + mark("end");
      }
      case "comment":
        if (this.inHeader || !this.model.comments?.some((comment) => comment.id === item.id)) return "";
        if (item.at === "start") return tag("w:commentRangeStart", { "w:id": item.id });
        this.commented.add(item.id);
        return tag("w:commentRangeEnd", { "w:id": item.id }) + tag("w:r", null, tag("w:commentReference", { "w:id": item.id }));
      case "link":
        return tag("w:hyperlink", { "r:id": part.relate("hyperlink", item.href, true) }, this.inlines(item.children, part));
      case "note": {
        const list = this.notes[item.kind];
        const id = list.length + 1;
        list.push(""); // Notes may hold further notes; keep the place.
        const reference = run(tag(`w:${item.kind}Ref`), { vertical: "super" });
        const [first, ...rest] = item.blocks;
        const noteStart = first?.type === "paragraph" ? first : { type: "paragraph" as const, props: {}, children: [] };
        const start = this.paragraph(noteStart, this.noteParts[item.kind]);
        const at = start.includes("</w:pPr>") ? start.indexOf("</w:pPr>") + 8 : start === "<w:p/>" ? -1 : 5;
        const head = at < 0 ? `<w:p>${reference}</w:p>` : `${start.slice(0, at)}${reference}${start.slice(at)}`;
        list[id - 1] = tag(`w:${item.kind}`, { "w:id": id }, head,
          this.blocks(first?.type === "paragraph" ? rest : item.blocks, this.noteParts[item.kind], first?.type !== "paragraph" || rest.length > 0));
        return run(tag(`w:${item.kind}Reference`, { "w:id": id }), { vertical: "super" });
      }
      case "image": {
        const target = this.image(item.image);
        if (!target) return "";
        const id = ++this.shapeId;
        const size = { cx: emu(item.width), cy: emu(item.height) };
        const picture = tag("pic:pic", null,
          tag("pic:nvPicPr", null, tag("pic:cNvPr", { id, name: `Image ${id}`, descr: item.alt }), tag("pic:cNvPicPr")),
          tag("pic:blipFill", null, tag("a:blip", { "r:embed": part.relate("image", target) }), tag("a:stretch", null, tag("a:fillRect"))),
          tag("pic:spPr", null, tag("a:xfrm", null, tag("a:off", { x: 0, y: 0 }), tag("a:ext", size)),
            tag("a:prstGeom", { prst: "rect" }, tag("a:avLst"))));
        return run(tag("w:drawing", null, this.place(id, size, item.float, item.alt, NS["xmlns:pic"], picture)));
      }
      case "textbox": {
        const id = ++this.shapeId;
        const size = { cx: emu(item.width), cy: emu(item.height) };
        const shape = tag("wps:wsp", null, tag("wps:cNvSpPr", { txBox: 1 }),
          tag("wps:spPr", null, tag("a:xfrm", null, tag("a:off", { x: 0, y: 0 }), tag("a:ext", size)),
            tag("a:prstGeom", { prst: "rect" }, tag("a:avLst")), fill(item.background),
            tag("a:ln", { w: 9525 }, fill(item.border))),
          tag("wps:txbx", null, tag("w:txbxContent", null, this.blocks(item.blocks, part, true))),
          tag("wps:bodyPr", { lIns: 91440, tIns: 45720, rIns: 91440, bIns: 45720 }, tag("a:spAutoFit")));
        const drawing = tag("w:drawing", null, this.place(id, size, item.float, undefined, NS["xmlns:wps"], shape));
        return tag("w:r", null, tag("mc:AlternateContent", null, tag("mc:Choice", { Requires: "wps" }, drawing)));
      }
    }
  }

  private place(id: number, size: { cx: number; cy: number }, float: Float | undefined, alt: string | undefined, uri: string, content: string) {
    const graphic = tag("a:graphic", { "xmlns:a": NS["xmlns:a"] }, tag("a:graphicData", { uri }, content));
    const about = tag("wp:docPr", { id, name: `Object ${id}`, descr: alt });
    if (!float) return tag("wp:inline", { distT: 0, distB: 0, distL: 0, distR: 0 }, tag("wp:extent", size), about, graphic);
    return tag("wp:anchor", { distT: 0, distB: 0, distL: 114300, distR: 114300, simplePos: 0, relativeHeight: id,
      behindDoc: float.behind ? 1 : 0, locked: 0, layoutInCell: 1, allowOverlap: 1 },
    tag("wp:simplePos", { x: 0, y: 0 }),
    tag("wp:positionH", { relativeFrom: float.fromX }, tag("wp:posOffset", null, String(emu(float.x)))),
    tag("wp:positionV", { relativeFrom: float.fromY }, tag("wp:posOffset", null, String(emu(float.y)))),
    tag("wp:extent", size), tag("wp:effectExtent", { l: 0, t: 0, r: 0, b: 0 }),
    float.wrap === "none" ? tag("wp:wrapNone") : float.wrap === "topAndBottom" ? tag("wp:wrapTopAndBottom") : tag("wp:wrapSquare", { wrapText: "bothSides" }),
    about, graphic);
  }

  private image(image: ImageData): string | null {
    const known = this.images.get(image.bytes);
    if (known) return known;
    const extension = imageExtension(image.bytes) ?? image.extension;
    if (!IMAGE_TYPES[extension]) return null;
    this.extensions.add(extension);
    const name = `media/image${this.images.size + 1}.${extension}`;
    this.images.set(image.bytes, name);
    this.files.push([`word/${name}`, image.bytes, extension === "png" || extension === "jpeg"]);
    return name;
  }
}

const SPACER = '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/></w:rPr></w:pPr></w:p>';

const text = escapeXml;

const initials = (name: string) => name.split(/\s+/).map((word) => [...word][0] ?? "").join("").slice(0, 9);

const optional = (name: string, body: string) => body ? tag(name, null, body) : "";

const run = (content: string, props?: CharProps, style?: string) => content
  ? tag("w:r", null, optional("w:rPr", (style ? tag("w:rStyle", { "w:val": style }) : "") + (props ? charProps(props) : "")), content) : "";

const fill = (color: string | undefined) => color ? tag("a:solidFill", null, tag("a:srgbClr", { val: color })) : tag("a:noFill");

const shade = (fill: string) => tag("w:shd", { "w:val": "clear", "w:color": "auto", "w:fill": fill });

function charProps(props: CharProps): string {
  return [
    props.font && tag("w:rFonts", { "w:ascii": props.font, "w:hAnsi": props.font, "w:eastAsia": props.font, "w:cs": props.font }),
    flag("w:b", props.bold), flag("w:i", props.italic), flag("w:caps", props.caps), flag("w:smallCaps", props.smallCaps),
    flag("w:strike", props.strike), flag("w:outline", props.outline), flag("w:shadow", props.shadow), flag("w:emboss", props.emboss), flag("w:imprint", props.imprint), flag("w:vanish", props.hidden),
    props.color && tag("w:color", { "w:val": props.color }),
    props.size && tag("w:sz", { "w:val": Math.round(props.size) }) + tag("w:szCs", { "w:val": Math.round(props.size) }),
    props.underline && tag("w:u", { "w:val": props.underline }),
    props.background && shade(props.background),
    props.vertical && tag("w:vertAlign", { "w:val": props.vertical === "super" ? "superscript" : "subscript" }),
  ].filter(Boolean).join("");
}

/** Word counts at most 31 points, either from the edge of the page or from the text. */
function pageBorder(section: Section, { lines, gap }: PageBorder): string {
  const fromPage = SIDES.every((side) => (gap[side] ?? 0) <= 31 * 20);
  return tag("w:pgBorders", { "w:offsetFrom": fromPage ? "page" : "text" }, ...SIDES.map((side) => {
    const line = lines[side];
    const space = fromPage ? gap[side] ?? 0 : section[side] - (gap[side] ?? 0);
    return line && tag(`w:${side}`, { "w:val": line.style, "w:sz": line.size, "w:space": Math.min(31, Math.max(0, Math.round(space / 20))), "w:color": line.color });
  }));
}

function borders(set: Borders | undefined): string {
  const names = { top: "top", left: "left", bottom: "bottom", right: "right", insideH: "insideH", insideV: "insideV" } as const;
  return (Object.keys(names) as (keyof Borders)[]).map((side) => set?.[side] && border(names[side], set[side]!)).filter(Boolean).join("");
}

const margins = (set: Margins | undefined) =>
  SIDES.map((side) => set?.[side] !== undefined && tag(`w:${side}`, { "w:w": Math.round(set[side]!), "w:type": "dxa" })).filter(Boolean).join("");

const border = (name: string, { style, size, color }: Border) =>
  tag(`w:${name}`, { "w:val": style, "w:sz": style === "none" ? 0 : Math.max(2, size), "w:space": 0, "w:color": color });

function paraProps(props: ParaProps): string {
  const { firstLine } = props;
  return [
    flag("w:keepNext", props.keepNext), flag("w:keepLines", props.keepLines), flag("w:pageBreakBefore", props.pageBreakBefore),
    props.list !== undefined && tag("w:numPr", null, tag("w:ilvl", { "w:val": props.level ?? 0 }), tag("w:numId", { "w:val": props.list })),
    flag("w:suppressLineNumbers", props.unnumbered),
    optional("w:pBdr", borders(props.borders && { ...props.borders, insideH: undefined, insideV: undefined })),
    props.background && shade(props.background),
    props.tabs?.length && tag("w:tabs", null, ...props.tabs.map((stop) => tag("w:tab", {
      "w:val": stop.align, "w:leader": stop.leader, "w:pos": Math.round(stop.position),
    }))),
    (props.before ?? props.after ?? props.line) !== undefined && tag("w:spacing", {
      "w:before": round(props.before), "w:after": round(props.after), "w:line": round(props.line),
      "w:lineRule": props.line === undefined ? undefined : props.lineRule ?? "auto",
    }),
    (props.left ?? props.right ?? firstLine) !== undefined && tag("w:ind", {
      "w:left": round(props.left), "w:right": round(props.right),
      "w:firstLine": firstLine !== undefined && firstLine >= 0 ? round(firstLine) : undefined,
      "w:hanging": firstLine !== undefined && firstLine < 0 ? round(-firstLine) : undefined,
    }),
    flag("w:contextualSpacing", props.contextualSpacing),
    props.align && tag("w:jc", { "w:val": props.align === "justify" ? "both" : props.align }),
    props.outline !== undefined && tag("w:outlineLvl", { "w:val": props.outline }),
  ].filter(Boolean).join("");
}

const round = (value: number | undefined) => value === undefined ? undefined : Math.round(value);

const listLevel = (level: ListLevel, index: number) => tag("w:lvl", { "w:ilvl": index },
  tag("w:start", { "w:val": level.start }), tag("w:numFmt", { "w:val": level.format }), tag("w:lvlText", { "w:val": level.text }),
  tag("w:lvlJc", { "w:val": "left" }),
  tag("w:pPr", null, tag("w:ind", { "w:left": Math.round(level.left), "w:hanging": level.hanging >= 0 ? Math.round(level.hanging) : undefined,
    "w:firstLine": level.hanging < 0 ? Math.round(-level.hanging) : undefined })),
  level.font && tag("w:rPr", null, tag("w:rFonts", { "w:ascii": level.font, "w:hAnsi": level.font, "w:hint": "default" })));

const numberInstance = (list: ListDef, abstract: number) => tag("w:num", { "w:numId": list.id }, tag("w:abstractNumId", { "w:val": abstract }),
  ...Object.entries(list.starts ?? {}).map(([level, start]) =>
    tag("w:lvlOverride", { "w:ilvl": level }, tag("w:startOverride", { "w:val": start }))));
