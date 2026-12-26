import { describe, expect, it } from "vitest";
import { readOoxmlPart } from "@docx-editor.dev/core/store";
import { docxToOdt, encryptOffice, openDocument } from "../src/formats";
import { unzip } from "../src/formats/bytes";
import { readDocx } from "../src/formats/docx-read";
import { writeDocx } from "../src/formats/docx-write";
import { emptySection, paragraph, type DocModel, type Section } from "../src/formats/model";
import { readOdt } from "../src/formats/odt-read";
import { countText, countTree } from "../src/word-count";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const tree = (body: string) => {
  const read = readOoxmlPart(`<w:document xmlns:w="${W}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><w:body>${body}</w:body></w:document>`, { name: "word/document.xml", contentType: "application/xml" });
  if (!read.ok) throw new Error("unreadable");
  return countTree(read.part.root as never);
};
const run = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;

describe("counting words", () => {
  it("splits at spaces only, as Word does", () => {
    expect(countText("Ali'nin 3 kedisi – çok-tatlı!")).toEqual({ words: 5, letters: 25, characters: 29, paragraphs: 1 });
    expect(countText("bir iki\nüç\n\n")).toEqual({ words: 3, letters: 8, characters: 9, paragraphs: 2 });
    expect(countText("東京 is 大")).toMatchObject({ words: 4 });
    expect(countText("🙂 a")).toEqual({ words: 2, letters: 2, characters: 3, paragraphs: 1 });
    expect(countText("")).toEqual({ words: 0, letters: 0, characters: 0, paragraphs: 0 });
  });
  it("joins the pieces of a word and leaves out what is not there", () => {
    expect(tree(`<w:p><w:pPr><w:jc w:val="left"/></w:pPr>${run("bi")}${run("r iki")}</w:p>`)).toEqual({ words: 2, letters: 6, characters: 7, paragraphs: 1 });
    expect(tree(`<w:p>${run("kalan ")}<w:del w:id="1" w:author="a"><w:r><w:delText>silinen</w:delText></w:r></w:del><w:ins w:id="2" w:author="a">${run("eklenen")}</w:ins></w:p>`)).toMatchObject({ words: 2 });
    expect(tree(`<w:p><w:r><w:instrText>PAGE</w:instrText></w:r>${run("7")}</w:p><w:p/>`)).toEqual({ words: 1, letters: 1, characters: 1, paragraphs: 1 });
  });
  it("counts tables, and text boxes once", () => {
    expect(tree(`<w:tbl><w:tr><w:tc><w:p>${run("a b")}</w:p></w:tc><w:tc><w:p>${run("c")}</w:p></w:tc></w:tr></w:tbl>`)).toMatchObject({ words: 3, paragraphs: 2 });
    const box = `<w:txbxContent><w:p>${run("kutu içi")}</w:p></w:txbxContent>`;
    expect(tree(`<w:p>${run("dış")}<w:r><mc:AlternateContent><mc:Choice Requires="wps">${box}</mc:Choice><mc:Fallback>${box}</mc:Fallback></mc:AlternateContent></w:r></w:p>`)).toMatchObject({ words: 3, paragraphs: 2 });
  });
});

describe("columns and page borders", () => {
  const model = (section: Partial<Section>): DocModel => ({ defaults: {}, styles: [], lists: [], losses: new Set(), sections: [{ ...emptySection(), blocks: [paragraph("metin")], ...section }] });
  const line = { style: "double", size: 4, color: "FF0000" };
  const lines = { top: line, left: line, bottom: line, right: line };
  const pageGap = { top: 480, left: 480, bottom: 480, right: 480 };
  it("stay in DOCX", () => {
    const docx = writeDocx(model({ columns: 2, columnGap: 600, columnLine: true, border: { lines, gap: pageGap } }));
    const [section] = readDocx(docx).sections;
    expect(section).toMatchObject({ columns: 2, columnGap: 600, columnLine: true, border: { lines, gap: pageGap } });
    const xml = new TextDecoder().decode(unzip(docx)["word/document.xml"]);
    expect(xml.indexOf("<w:pgBorders")).toBeGreaterThan(xml.indexOf("<w:pgMar"));
    expect(xml.indexOf("<w:cols")).toBeGreaterThan(xml.indexOf("<w:pgBorders"));
  });
  it("survive ODT, with the text in the same place", () => {
    const [section] = readOdt(unzip(docxToOdt(writeDocx(model({ columns: 3, columnLine: true, border: { lines, gap: pageGap } }))).bytes)).sections;
    expect(section).toMatchObject({ columns: 3, columnLine: true, border: { lines: { top: line, right: line } } });
    for (const side of ["top", "left", "bottom", "right"] as const) {
      expect(Math.abs(section!.border!.gap[side]! - 480)).toBeLessThan(6);
      expect(Math.abs(section![side] - 1417)).toBeLessThan(6);
    }
  });
  it("keep their distance from the text", () => {
    const gap = { top: 1200, left: 1200, bottom: 1200, right: 1200 };
    const [section] = readDocx(writeDocx(model({ border: { lines, gap } }))).sections;
    for (const side of ["top", "left"] as const) expect(Math.abs(section!.border!.gap[side]! - 1200)).toBeLessThan(20);
  });
});

it("a password can be given to a document and taken away again", () => {
  const plain = writeDocx({ defaults: {}, styles: [], lists: [], losses: new Set(), sections: [{ ...emptySection(), blocks: [paragraph("metin")] }] });
  const opened = openDocument(encryptOffice(plain, { password: "deneme ğ" }), "deneme ğ");
  expect(opened.secret?.password).toBe("deneme ğ");
  expect(openDocument(opened.docx).secret).toBeNull();
});
