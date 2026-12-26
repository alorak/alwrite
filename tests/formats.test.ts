import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { docxToOdt, openDocument } from "../src/formats";
import { unzip, zip } from "../src/formats/bytes";
import { readDoc } from "../src/formats/doc-read";
import { readDocx } from "../src/formats/docx-read";
import { writeDocx } from "../src/formats/docx-write";
import { FormatError, plainText, type DocModel, type Inline, type Paragraph, type Table } from "../src/formats/model";
import { readOdt } from "../src/formats/odt-read";
import { readOle } from "../src/formats/ole";
import { parseXml, tag } from "../src/formats/xml";

// rapor.docx was written by alwrite; LibreOffice made the DOC and the ODT from it.
const file = (name: string) => new Uint8Array(readFileSync(new URL(`fixtures/${name}`, import.meta.url)));

const paragraphs = (model: DocModel) => model.sections.flatMap((section) => section.blocks).filter((block): block is Paragraph => block.type === "paragraph");
const inlines = (model: DocModel): Inline[] => paragraphs(model).flatMap((block) => block.children)
  .flatMap((item) => item.type === "link" ? [item, ...item.children] : [item]);
const withText = (model: DocModel, text: string) => inlines(model).find((item) => item.type === "text" && item.text.includes(text)) as Extract<Inline, { type: "text" }>;

const throughOdt = () => readOdt(unzip(docxToOdt(file("rapor.docx")).bytes));
const throughDoc = () => readDocx(openDocument(file("rapor.doc")).docx);
const throughOdtFile = () => readDocx(openDocument(file("rapor.odt")).docx);

describe.each([
  ["DOCX", () => readDocx(file("rapor.docx"))],
  ["DOC", () => readDoc(readOle(file("rapor.doc")))],
  ["DOC → DOCX", throughDoc],
  ["ODT", () => readOdt(unzip(file("rapor.odt")))],
  ["ODT → DOCX", throughOdtFile],
  ["DOCX → ODT", throughOdt],
])("%s", (_name, open) => {
  const model = open();

  it("keeps the text, with all Turkish letters", () => {
    const text = plainText(model.sections.flatMap((section) => section.blocks));
    for (const part of ["Çalışma Raporu", "İğde, şeker, ğ, ı, Ö, ü.", "Alt madde", "120,50 ₺", "İkinci sayfa", "örnek sayfa\tsekme sonrası"]) expect(text).toContain(part);
  });

  it("keeps character formatting", () => {
    expect(withText(model, "kalın").props.bold).toBe(true);
    expect(withText(model, "eğik").props.italic).toBe(true);
    expect(withText(model, "altı çizili").props.underline).toBe("single");
    expect(withText(model, "renkli").props).toMatchObject({ color: "C00000", size: 28 });
  });

  it("keeps headings", () => {
    const title = paragraphs(model).find((block) => plainText([block]) === "Çalışma Raporu")!;
    const style = model.styles.find((item) => item.id === title.style)!;
    expect(style.name).toBe("heading 1");
    expect(title.props.outline ?? style.para.outline).toBe(0);
  });

  it("keeps lists, their levels and their numbering", () => {
    const item = (text: string) => paragraphs(model).find((block) => plainText([block]) === text)!;
    const level = (text: string) => model.lists.find((list) => list.id === item(text).props.list)!.levels[item(text).props.level ?? 0]!;
    expect(level("Birinci madde")).toMatchObject({ format: "decimal", text: "%1." });
    expect(level("Alt madde")).toMatchObject({ format: "lowerLetter", text: "%2)" });
    expect(level("Madde imi").format).toBe("bullet");
    expect(item("Araya giren satır").props.list).toBeFalsy();
  });

  it("keeps the table with merged cells, shading and borders", () => {
    const table = model.sections[0]!.blocks.find((block): block is Table => block.type === "table")!;
    expect(table.rows).toHaveLength(3);
    expect(table.rows[0]!.cells[0]!.background).toBe("DCE6FF");
    expect(table.rows[1]!.cells[0]!.merge).toBe("start");
    expect(table.rows[2]!.cells[0]!.merge).toBe("continue");
    expect(table.rows[2]!.cells[1]!.span).toBe(2);
    expect((table.borders ?? table.rows[0]!.cells[0]!.borders)!.top!.style).toBe("single");
    for (const width of table.columns) expect(Math.abs(width - 3000)).toBeLessThan(20);
  });

  it("keeps the picture and its size", () => {
    const image = inlines(model).find((item) => item.type === "image")!;
    expect(image.type === "image" && image.image.extension).toBe("png");
    expect(image).toMatchObject({ width: expect.closeTo(1440, -1), height: expect.closeTo(960, -1) });
  });

  it("keeps links, notes, page fields and page breaks", () => {
    expect(inlines(model).find((item) => item.type === "link")).toMatchObject({ href: "https://example.com/belge" });
    const note = inlines(model).find((item) => item.type === "note")!;
    expect(note.type === "note" && plainText(note.blocks).trim()).toBe("Dipnot metni.");
    const { header, footer } = model.sections[0]!;
    expect(plainText(header.default!)).toContain("Örnek A.Ş.");
    const fields = (footer.default![0] as Paragraph).children.filter((item) => item.type === "field").map((item) => item.type === "field" && item.kind);
    expect(fields).toEqual(["PAGE", "NUMPAGES"]);
    const last = paragraphs(model).find((block) => plainText([block]).includes("İkinci sayfa"))!;
    expect(last.props.pageBreakBefore || inlines(model).some((item) => item.type === "break" && item.kind === "page")).toBe(true);
  });

  it("keeps the page size", () => {
    expect(model.sections[0]).toMatchObject({ width: expect.closeTo(11906, -1), height: expect.closeTo(16838, -1), left: expect.closeTo(1417, -1) });
  });
});

describe("the format of a file", () => {
  it("goes by content", () => {
    expect(openDocument(file("rapor.docx")).format).toBe("docx");
    expect(openDocument(file("rapor.doc")).format).toBe("doc");
    expect(openDocument(file("rapor.odt")).format).toBe("odt");
  });
  it("explains what it cannot open", () => {
    const code = (bytes: Uint8Array) => { try { openDocument(bytes); } catch (error) { return (error as FormatError).code; } return "opened"; };
    const text = (value: string) => new TextEncoder().encode(value);
    expect(code(text("{\\rtf1\\ansi hi}"))).toBe("rtf");
    expect(code(text("<html></html>"))).toBe("unknown");
    expect(code(new Uint8Array())).toBe("unknown");
    expect(code(zip([["xl/workbook.xml", "<x/>"], ["[Content_Types].xml", "<x/>"]]))).toBe("unknown");
    expect(code(file("rapor.docx").subarray(0, 3000))).toBe("damaged");
  });
});

describe("damaged files", () => {
  // Deterministic damage: the same bytes on every run.
  const damage = (bytes: Uint8Array, seed: number) => {
    const out = bytes.slice();
    let state = seed * 7919 + 1;
    for (let i = 0; i < 40; i++) {
      state = (state * 48271) % 2147483647;
      out[state % out.length] = (state >> 8) & 255;
    }
    return out;
  };
  it("open or fail with an error of our own, and never hang", () => {
    for (let seed = 1; seed <= 150; seed++) {
      try { readDocx(openDocument(damage(file("rapor.doc"), seed)).docx); } catch (error) { expect(error).toBeInstanceOf(FormatError); }
    }
  }, 20_000);
});

describe("written files", () => {
  it("are well-formed XML throughout", () => {
    const text = "a <b> & \"c\" \u0001\ud800 ]]>";
    const model = readDocx(file("rapor.docx"));
    model.title = text;
    model.sections[0]!.blocks.unshift({ type: "paragraph", props: {}, children: [
      { type: "text", text, props: { font: 'A "B"' } }, { type: "link", href: "https://example.com/?a=1&b=<2>", children: [{ type: "text", text, props: {} }] }] });
    const docx = writeDocx(model);
    for (const bytes of [docx, docxToOdt(docx).bytes]) {
      for (const [name, content] of Object.entries(unzip(bytes))) if (/\.(xml|rels)$/.test(name)) expect(() => parseXml(content), name).not.toThrow();
    }
    expect(plainText(readOdt(unzip(docxToOdt(docx).bytes)).sections[0]!.blocks)).toContain('a <b> & "c"  ]]>');
  });
  it("put the ODT type first and uncompressed", () => {
    const { bytes } = docxToOdt(file("rapor.docx"));
    expect(new TextDecoder("latin1").decode(bytes.subarray(30, 77))).toBe("mimetypeapplication/vnd.oasis.opendocument.text");
  });
  it("keep repeated and leading spaces in ODT", () => {
    const model = readDocx(file("rapor.docx"));
    model.sections[0]!.blocks = [{ type: "paragraph", props: {}, children: [{ type: "text", text: "  a   b ", props: {} }, { type: "text", text: " c", props: { bold: true } }] }];
    expect(plainText(readOdt(unzip(docxToOdt(writeDocx(model)).bytes)).sections[0]!.blocks)).toBe("  a   b  c");
  });
});

describe("parseXml", () => {
  it("reads entities, CDATA and quotes, and rejects broken input", () => {
    expect(parseXml('<!DOCTYPE a [<!ENTITY x "y">]><a b=\'1 > "0"\'>&#x41;&amp;<![CDATA[<]]></a>')).toEqual({ name: "a", attrs: { b: '1 > "0"' }, children: ["A&", "<"] });
    for (const broken of ["<a>", "<a></b>", "<a", ""]) expect(() => parseXml(broken)).toThrow(FormatError);
  });
  it("round trips what tag writes", () => {
    expect(parseXml(tag("a", { b: '<"&', c: undefined }, tag("d"))).attrs).toEqual({ b: '<"&' });
  });
});

// Made by hand and saved as DOC by LibreOffice: tracked deletions and a table of 40 columns.
describe.each([["DOC", () => readDoc(readOle(file("changes.doc")))], ["DOCX", () => readDocx(file("changes.docx"))]])("%s with tracked changes", (_name, open) => {
  const model = open();

  it("joins paragraphs whose end was deleted, and leaves one whose end remains", () => {
    expect(paragraphs(model).map((block) => plainText([block]))).toEqual(["First", "", "Joined text", "Last"]);
    expect(model.losses.has("changes")).toBe(true);
  });

  it("reads rows whose properties are too long for their usual place", () => {
    const table = model.sections[0]!.blocks.find((block): block is Table => block.type === "table")!;
    expect(table.rows.map((row) => row.cells.length)).toEqual([40, 40]);
    expect(table.rows[1]!.cells[39]!.background).toBe("FFEECC");
  });
});
