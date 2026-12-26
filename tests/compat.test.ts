import { describe, expect, it } from "vitest";
import { openDocument, restoreDocx, unprotect } from "../src/formats";
import { unzip, zip } from "../src/formats/bytes";
import { hasPassword } from "../src/formats/protection";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const PASSWORD = '<w:documentProtection w:edit="readOnly" w:enforcement="1" w:cryptAlgorithmSid="4" w:hash="YWJj" w:salt="ZGVm"/>';
const open = (id: number, content: string) => `<w:permStart w:id="${id}" w:edGrp="everyone"/>${content}<w:permEnd w:id="${id}"/>`;
const p = (text: string, style = "") => `<w:p>${style && `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`}<w:r><w:t>${text}</w:t></w:r></w:p>`;
const style = (id: string, name: string, more = "") => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${more}</w:style>`;

function docx(body: string, extra: Record<string, string> = {}, root = W): Uint8Array {
  return zip(Object.entries({
    "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    "_rels/.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<w:document ${root}><w:body>${body}<w:sectPr/></w:body></w:document>`,
    ...extra,
  }));
}
const settings = (protection: string) => ({ "word/settings.xml": `<w:settings ${W}><w:zoom w:percent="100"/>${protection}</w:settings>` });
const part = (bytes: Uint8Array, name = "word/document.xml") => new TextDecoder().decode(unzip(bytes)[name]);
const all = (bytes: Uint8Array) => Object.fromEntries(Object.keys(unzip(bytes)).map((name) => [name, part(bytes, name)]));

describe("protected documents with open parts", () => {
  const body = p("BAŞLIK") + `<w:p>${open(1, "<w:r><w:t>ad</w:t></w:r>")}<w:r><w:t> SEMİNERİ</w:t></w:r></w:p>`
    + `<w:tbl><w:tr><w:tc>${p("kilitli hücre")}</w:tc><w:tc>${open(2, p("açık hücre"))}</w:tc></w:tr></w:tbl>` + open(3, p("gövde") + p("devam")) + p("SON");
  const file = docx(body, { ...settings(PASSWORD), "word/header1.xml": `<w:hdr ${W}>${p("üst bilgi")}</w:hdr>` });
  const opened = openDocument(file);

  it("locks what is protected and nothing else", () => {
    const xml = part(opened.docx);
    const locked = [...xml.matchAll(/<w:sdtContent>(.*?)<\/w:sdtContent>/g)].map((match) => match[1]!.replace(/<[^>]*>/g, ""));
    expect(locked).toEqual(["BAŞLIK", " SEMİNERİ", "kilitli hücre", "SON"]);
    expect(part(opened.docx, "word/header1.xml")).toContain("sdtContentLocked");
    expect(part(opened.docx, "word/settings.xml")).toContain('w:enforcement="0"');
  });
  it("puts everything back", () => {
    expect(all(restoreDocx(opened.docx, opened.undo!))).toEqual(all(file));
  });
  it("keeps what was typed and the password", () => {
    const files = Object.entries(unzip(opened.docx)).map(([name, bytes]): [string, string] => [name, new TextDecoder().decode(bytes).replace("gövde", "yeni gövde")]);
    const saved = restoreDocx(zip(files), opened.undo!);
    expect(part(saved)).toBe(part(file).replace("gövde", "yeni gövde"));
    expect(part(saved, "word/settings.xml")).toContain(PASSWORD);
  });
  it("leaves other protection to the editor", () => {
    for (const kind of ["forms", "trackedChanges"]) expect(openDocument(docx(body, settings(`<w:documentProtection w:edit="${kind}" w:enforcement="1"/>`))).undo).toBeNull();
    expect(openDocument(docx(p("a"), settings(PASSWORD))).undo).toBeNull();
    expect(openDocument(docx(body, settings(PASSWORD.replace('enforcement="1"', 'enforcement="0"')))).undo).toBeNull();
  });
  it("knows a password and lifts protection without one", () => {
    const plain = '<w:documentProtection w:edit="readOnly" w:enforcement="1"/>';
    expect(hasPassword(PASSWORD)).toBe(true);
    expect(hasPassword(plain)).toBe(false);
    expect(part(unprotect(docx(p("a"), settings(plain))), "word/settings.xml")).not.toContain("documentProtection");
  });
});

describe("files the editor cannot take as they are", () => {
  it("shows the editor the English ids of Word's own styles", () => {
    const styles = `<w:styles ${W}>${style("Balk1", "heading 1", '<w:next w:val="Normal"/><w:link w:val="Balk1Char"/>')}${style("DipnotMetni", "footnote text", '<w:basedOn w:val="Balk1"/>')}${style("Ozel", "Özel")}</w:styles>`;
    const file = docx(p("Giriş", "Balk1") + p("Balk1", "Ozel"), { "word/styles.xml": styles });
    const { docx: seen, undo } = openDocument(file);
    expect(part(seen)).toContain('<w:pStyle w:val="Heading1"/>');
    expect(part(seen)).toContain('<w:pStyle w:val="Ozel"/>');
    expect(part(seen)).toContain("<w:t>Balk1</w:t>");
    expect(part(seen, "word/styles.xml")).toContain('w:styleId="FootnoteText"><w:name w:val="footnote text"/><w:basedOn w:val="Heading1"/>');
    expect(all(restoreDocx(seen, undo!))).toEqual(all(file));
  });
  it("does not touch an English id that is taken", () => {
    const styles = `<w:styles ${W}>${style("Balk1", "heading 1")}${style("Heading1", "Benim başlığım")}</w:styles>`;
    expect(openDocument(docx(p("a", "Balk1"), { "word/styles.xml": styles })).undo).toBeNull();
  });
  it("drops the wildcard hints of Word for Mac", () => {
    const root = `${W} xmlns:ve="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:mv="urn:mv" ve:Ignorable="mv" ve:PreserveAttributes="mv:*"`;
    const xml = part(openDocument(docx(p("a"), {}, root)).docx);
    expect(xml).not.toContain("PreserveAttributes");
    expect(xml).toContain('ve:Ignorable="mv"');
  });
  it("gives an empty header, footer and body a paragraph", () => {
    const seen = openDocument(docx("", { "word/header1.xml": `<w:hdr ${W}></w:hdr>`, "word/footer1.xml": `<w:ftr ${W}/>` })).docx;
    expect(part(seen, "word/header1.xml")).toBe(`<w:hdr ${W}><w:p/></w:hdr>`);
    expect(part(seen, "word/footer1.xml")).toBe(`<w:ftr ${W}><w:p/></w:ftr>`);
    expect(part(seen)).toContain("<w:body><w:p/><w:sectPr/>");
  });
  it("lets go of links to what is not in the file", () => {
    const link = (id: string, target: string, more = "") => `<Relationship Id="${id}" Type="urn:x" Target="${target}"${more}/>`;
    const links = (...tags: string[]) => ({ "word/media/a%20b.png": "x", "word/a b.xml": "<a/>", "word/_rels/document.xml.rels": `<Relationships xmlns="urn:r">${tags.join("")}</Relationships>` });
    const fine = [link("a", "a%20b.xml"), link("b", "/word/document.xml"), link("c", "../word/a b.xml"), link("d", "http://example.com/a", ' TargetMode="External"')];
    const loose = [link("e", "media/yok.png"), link("f", "NULL"), link("g", "#_Toc1", ' TargetMode="Internal"')];
    expect(openDocument(docx(p("a"), links(...fine))).undo).toBeNull();
    const file = docx(p("a"), links(...fine, ...loose));
    const { docx: seen, undo } = openDocument(file);
    expect(part(seen, "word/_rels/document.xml.rels").match(/TargetMode="External"/g)).toHaveLength(4);
    expect(all(restoreDocx(seen, undo!))).toEqual(all(file));
  });
  it("knows when changes should be tracked", () => {
    const tracked = (more: string) => openDocument(docx(p("a"), settings(more))).tracked;
    expect(tracked("<w:trackRevisions/>")).toBe(true);
    expect(tracked('<w:trackRevisions w:val="0"/>')).toBe(false);
    expect(tracked('<w:documentProtection w:edit="trackedChanges" w:enforcement="1"/>')).toBe(true);
    expect(tracked('<w:documentProtection w:edit="trackedChanges" w:enforcement="0"/>')).toBe(false);
  });
  it("leaves every other file as it is", () => {
    const file = docx(p("a"));
    expect(openDocument(file).docx).toBe(file);
  });
});
