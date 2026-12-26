import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { docxToOdt, openDocument } from "../src/formats";
import { unzip, zip } from "../src/formats/bytes";
import { readDocx } from "../src/formats/docx-read";
import { writeDocx } from "../src/formats/docx-write";
import { emptySection, paragraph, shareMargins, type Cell, type DocModel, type Table } from "../src/formats/model";
import { readOdt } from "../src/formats/odt-read";

const cell = (text: string, more: Partial<Cell> = {}): Cell => ({ span: 1, width: 3000, blocks: [paragraph(text)], ...more });
const table = (more: Partial<Table> = {}): Table => ({ type: "table", columns: [3000, 3000], indent: 200, rows: [{ cells: [cell("bir"), cell("iki", { margins: { left: 300, top: 60 } })] }], ...more });
const model = (block: Table): DocModel => ({ defaults: {}, styles: [], lists: [], losses: new Set(), sections: [{ ...emptySection(), blocks: [block, paragraph("")] }] });
const first = (found: DocModel) => found.sections.flatMap((section) => section.blocks).find((block) => block.type === "table") as Table;
const change = (docx: Uint8Array, name: string, edit: (xml: string) => string) => {
  const parts = unzip(docx);
  parts[name] = new TextEncoder().encode(edit(new TextDecoder().decode(parts[name])));
  return zip(Object.entries(parts));
};

const margins = { top: 0, left: 108, bottom: 0, right: 108 };

describe("the margins of table cells", () => {
  it("stay in DOCX", () => {
    const docx = writeDocx(model(table({ margins })));
    const found = first(readDocx(docx));
    expect(found).toMatchObject({ indent: 200, margins });
    expect(found.rows[0]!.cells.map((item) => item.margins)).toEqual([undefined, { left: 300, top: 60 }]);
    const xml = new TextDecoder().decode(unzip(docx)["word/document.xml"]);
    expect(xml.indexOf("<w:tblCellMar")).toBeGreaterThan(xml.indexOf("<w:tblLayout"));
  });
  it("survive ODT, and the table stays where it was", () => {
    const found = first(readOdt(unzip(docxToOdt(writeDocx(model(table({ margins })))).bytes)));
    const [one, two] = found.rows[0]!.cells.map((item) => ({ ...found.margins, ...item.margins }));
    for (const [side, size] of Object.entries(margins)) expect(Math.abs(one![side as "top"]! - size)).toBeLessThan(4);
    expect(Math.abs(two!.left! - 300)).toBeLessThan(4);
    expect(Math.abs(two!.top! - 60)).toBeLessThan(4);
    expect(Math.abs(found.indent! - 200)).toBeLessThan(4);
  });
  it("come from the style of the table", () => {
    const styled = change(writeDocx(model(table())), "word/styles.xml", (xml) => xml.replace("</w:styles>",
      '<w:style w:type="table" w:default="1" w:styleId="Plain"><w:tblPr><w:tblCellMar><w:left w:w="90" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>'));
    expect(first(readDocx(styled)).margins).toEqual({ left: 90, right: 80 });
  });
  it("shift the edge in files from before Word 2013, whose indent is that of the text", () => {
    const old = change(writeDocx(model(table({ margins }))), "word/settings.xml", (xml) => xml.replace(/(compatibilityMode"[^>]*w:val=")15/, (_, before) => `${before}14`));
    expect(first(readDocx(old)).indent).toBe(92);
  });
  it.each(["rapor.odt", "rapor.doc"])("are read from %s", (name) => {
    const found = first(readDocx(openDocument(new Uint8Array(readFileSync(`tests/fixtures/${name}`))).docx));
    expect(Math.abs(found.margins!.left! - 108)).toBeLessThan(4);
    expect(Math.abs(found.margins!.right! - 108)).toBeLessThan(4);
    expect(found.margins).toMatchObject({ top: 0, bottom: 0 });
    expect(found.columns.reduce((sum, width) => sum + width, 0)).toBeGreaterThan(8900);
  });
  it("are given to the table where most cells have them", () => {
    const own = (left: number) => ({ top: 0, left, bottom: 0, right: 50 });
    const found = table({ rows: [{ cells: [cell("a", { margins: own(50) }), cell("b", { margins: own(50) }), cell("c", { margins: own(90) })] }] });
    shareMargins(found);
    expect(found.margins).toEqual(own(50));
    expect(found.rows[0]!.cells.map((item) => item.margins)).toEqual([undefined, undefined, { left: 90 }]);
  });
});
