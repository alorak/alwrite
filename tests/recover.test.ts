import { readFileSync } from "node:fs";
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { openDocument } from "../src/formats";
import { unzip, zip } from "../src/formats/bytes";
import { readDocx } from "../src/formats/docx-read";
import { plainText } from "../src/formats/model";
import { mendXml, unpack } from "../src/formats/recover";
import { parseXml } from "../src/formats/xml";

const file = (name: string) => new Uint8Array(readFileSync(new URL(`fixtures/${name}`, import.meta.url)));
const text = (docx: Uint8Array) => readDocx(docx).sections.map((section) => plainText(section.blocks)).join("\n");
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const rapor = unzip(file("rapor.docx"));
const pack = (parts: Record<string, Uint8Array | string>) => zip(Object.entries(parts));
const withBody = (body: string, head = "") => pack({ ...rapor, "word/document.xml": `${head}<w:document ${W}><w:body>${body}</w:body></w:document>` });
const p = (words: string) => `<w:p><w:r><w:t>${words}</w:t></w:r></w:p>`;

describe("damaged DOCX files", () => {
  it("that are fine are left alone", () => {
    expect(openDocument(file("rapor.docx")).repaired).toBe(false);
  });
  it("open without the list at the end of the archive", () => {
    const whole = file("rapor.docx");
    const list = whole.findLastIndex((_, i) => whole[i] === 0x50 && whole[i + 1] === 0x4b && whole[i + 2] === 1 && whole[i + 3] === 2);
    const opened = openDocument(whole.subarray(0, list - 20));
    expect(opened.repaired).toBe(true);
    expect(text(opened.docx)).toContain("Çalışma Raporu");
  });
  it("do not take the files of an embedded workbook for their own", () => {
    const book = zipSync({ "xl/styles.xml": new Uint8Array(40), "docProps/app.xml": new Uint8Array(40) });
    const whole = zipSync({ "word/document.xml": rapor["word/document.xml"]!, "word/embeddings/a.xlsx": [book, { level: 0 }], "word/styles.xml": rapor["word/styles.xml"]! });
    const { files, repaired } = unpack(whole.subarray(0, whole.length - 60));
    expect(repaired).toBe(true);
    expect(Object.keys(files).sort()).toEqual(["word/document.xml", "word/embeddings/a.xlsx", "word/styles.xml"]);
    expect(files["word/embeddings/a.xlsx"]).toEqual(book);
    expect(files["word/styles.xml"]).toEqual(rapor["word/styles.xml"]);
  });
  it("keep the text up to the point where they were cut off", () => {
    const body = Array.from({ length: 3000 }, (_, i) => p(`satır ${i} ${(i * 7919) % 10007}`)).join("");
    const cut = zip([["word/document.xml", `<w:document ${W}><w:body>${body}</w:body></w:document>`]]);
    const opened = openDocument(cut.subarray(0, cut.length >> 1));
    expect(opened.repaired).toBe(true);
    expect(text(opened.docx)).toMatch(/^satır 0 0\nsatır 1 7919\n/);
    expect(text(opened.docx).split("\n").length).toBeGreaterThan(1000);
  });
  it("lose a DTD but not the text next to it", () => {
    const opened = openDocument(withBody(p("önce &ad; &dosya; sonra"), '<!DOCTYPE x [<!ENTITY ad "Ayşe"><!ENTITY dosya SYSTEM "file:///etc/passwd">]>'));
    expect(opened.repaired).toBe(true);
    expect(text(opened.docx)).toBe("önce Ayşe  sonra");
  });
  it("may nest tables more deeply than the editor can", () => {
    let nested = p("en içte");
    for (let i = 0; i < 60; i++) nested = `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid><w:gridCol w:w="900"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="900"/></w:tcPr>${p(`kat ${i}`)}${nested}<w:p/></w:tc></w:tr></w:tbl>`;
    const opened = openDocument(withBody(nested + p("son")));
    expect(opened.repaired).toBe(true);
    const xml = new TextDecoder().decode(unzip(opened.docx)["word/document.xml"]);
    const words = text(opened.docx);
    for (const part of ["en içte", "kat 0", "kat 59", "son"]) expect(words).toContain(part);
    expect(xml.split("<w:tbl>").length - 1).toBe(20);
    expect(xml.split("<w:tblPr>").length - 1).toBe(20);
  });
});

it("XML is mended as far as it goes", () => {
  const mended = (xml: string) => mendXml(xml).replace(/^<\?.*\?>\n/, "");
  expect(mended("<a><b>x & y &nbsp;</a><c/>")).toBe("<a><b>x &amp; y \u00a0</b></a>");
  expect(mended('<a x="1" x="2" y=3>1 < 2</a>')).toBe('<a x="1" y="3">1 &lt; 2</a>');
  expect(mended("<a>\u0001<b c='\"'>t</b")).toBe('<a><b c="&quot;">t</b></a>');
  expect(mended("<w:tbl><w:tr><w:tc><w:p/></w:tc><w:tc>")).toContain("<w:tc><w:p/></w:tc></w:tr></w:tbl>");
  expect(mended("yalnızca yazı")).toBe("");
  // Whatever comes in, what goes out can be read.
  const source = '<?xml version="1.0"?><w:document w:a="1"><w:body><w:p><w:r><w:t>a &amp; b</w:t></w:r></w:p><!-- c --><w:tbl><w:tr><w:tc/></w:tr></w:tbl></w:body></w:document>';
  let state = 7;
  for (let round = 0; round < 3000; round++) {
    const chars = [...source];
    for (let i = 0; i < 4; i++) { state = (state * 48271) % 2147483647; chars[state % chars.length] = "<>\"'&/= ax\u0002"[(state >> 5) % 11]!; }
    const result = mendXml(chars.join(""));
    if (result) parseXml(result);
  }
});
