import { describe, expect, test } from "vitest";
import { textEffects, type Effects } from "../src/effects";
import { numberLines, sectionsOf } from "../src/line-numbers";
import { writeDocx } from "../src/formats/docx-write";
import { readDocx } from "../src/formats/docx-read";
import { readOdt } from "../src/formats/odt-read";
import { writeOdt } from "../src/formats/odt-write";
import { unzip, zip } from "../src/formats/bytes";
import { emptySection, paragraph, type DocModel, type LineNumbers, type Section } from "../src/formats/model";

type Node = { kind: string; id?: string; localName: string; namespaceUri: string; attributes: { localName: string; value: string }[]; children: Node[] };
const W14 = "http://schemas.microsoft.com/office/word/2010/wordml";
const node = (localName: string, attributes: Record<string, string | number> = {}, ...children: Node[]): Node =>
  ({ kind: "generic", localName, namespaceUri: W14, attributes: Object.entries(attributes).map(([name, value]) => ({ localName: name, value: String(value) })), children });

describe("text effects", () => {
  const read = (element: Node) => textEffects.read(element as never)?.attributes.value;
  const look = (effects: Effects, more = {}) => {
    const style: Record<string, unknown> = { setProperty(name: string, value: string) { style[name] = value; } };
    textEffects.draw(style as never, { effects, fontSizePt: 72, ...more }, 1);
    return style;
  };

  test("says how much shines through, not how much covers", () => {
    const shadow = node("shadow", { blurRad: 50800, dist: 38100, dir: 5400000 }, node("srgbClr", { val: "000000" }, node("alpha", { val: 60000 })));
    expect(read(shadow)).toBe("0|3|4|color-mix(in srgb, #000000 40%, transparent)");
    expect(look({ cast: read(shadow) }).textShadow).toBe("0px 3px 4px color-mix(in srgb, #000000 40%, transparent)");
  });
  test("leaves theme colours to the document", () => {
    const outline = node("textOutline", { w: 12700 }, node("solidFill", {}, node("schemeClr", { val: "accent1" })));
    expect(read(outline)).toBe("1|var(--theme-accent1, #4472C4)");
    const light = node("textFill", {}, node("solidFill", {}, node("schemeClr", { val: "tx1" }, node("lumMod", { val: 75000 }), node("lumOff", { val: 25000 }))));
    expect(read(light)).toBe("color-mix(in srgb, var(--theme-dk1, #000000) 75%, white)");
  });
  test("reads fills without a colour and with several", () => {
    expect(read(node("textFill", {}, node("noFill")))).toBe("transparent");
    const stops = node("gsLst", {}, node("gs", { pos: 100000 }, node("srgbClr", { val: "0000FF" })), node("gs", { pos: 0 }, node("srgbClr", { val: "FF0000" })));
    expect(read(node("textFill", {}, node("gradFill", {}, stops, node("lin", { ang: 5400000 }))))).toBe("linear-gradient(180deg, #FF0000 0%, #0000FF 100%)");
  });
  test("an effect that is switched off draws nothing", () => {
    expect(read(node("textOutline", { w: 9525 }, node("noFill")))).toBe("");
    expect(Object.keys(look({ outline: false, shadow: false, stroke: "" }))).toEqual(["setProperty"]);
  });
  test("embossed letters keep a colour of their own", () => {
    expect(look({ emboss: true }).color).toBe("#ffffff");
    expect(look({ emboss: true }, { color: "2F5496" }).color).toBeUndefined();
  });
  test("other elements are none of our business", () => {
    expect(textEffects.read(node("ligatures") as never)).toBeNull();
    expect(textEffects.read({ ...node("shadow"), namespaceUri: "other" } as never)).toBeNull();
  });
});

describe("line numbers", () => {
  let id = 0;
  const p = (name: string, ...properties: Node[]) => ({ ...node("p", {}, node("pPr", {}, ...properties)), id: name });
  const sect = (attributes?: Record<string, string | number>) => node("sectPr", {}, ...(attributes ? [node("lnNumType", attributes)] : []));
  const fragment = (paragraphId: string, lines: number, more = {}) => ({
    kind: "paragraph", paragraphId, props: [], box: { x: 0 }, indent: { left: 0 }, ...more,
    lines: Array.from({ length: lines }, () => ({ id: `${paragraphId}-${id++}`, contentX: 0, baseline: 10, spans: [] })),
  });
  const numbers = (body: Node[], pages: object[][]) => {
    const found = numberLines({ pages: pages.map((fragments) => ({ fragments })) } as never, sectionsOf(node("body", {}, ...body) as never));
    return pages.map((_, index) => [...found.get(index)?.values() ?? []].map((one) => one.text).join(" "));
  };

  test("start again on every page", () => {
    expect(numbers([p("a"), sect({ countBy: 1 })], [[fragment("a", 3)], [fragment("a", 2)]])).toEqual(["1 2 3", "1 2"]);
  });
  test("go on, and show only every second", () => {
    expect(numbers([p("a"), sect({ countBy: 2, restart: "continuous" })], [[fragment("a", 3)], [fragment("a", 3)]])).toEqual(["2", "4 6"]);
  });
  test("start with the section, one after the stored number", () => {
    expect(numbers([p("a", sect({ countBy: 1, restart: "continuous" })), p("b"), sect({ countBy: 1, restart: "newSection", start: 9 })], [[fragment("a", 2), fragment("b", 2)]])).toEqual(["1 2 10 11"]);
  });
  test("leave out sections without them, silent paragraphs, tables and frames", () => {
    const silent = { props: [{ localName: "suppressLineNumbers" }] };
    expect(numbers([p("a", sect()), p("b"), p("c"), p("d"), p("e"), sect({ countBy: 1 })],
      [[fragment("a", 2), fragment("b", 1), fragment("c", 1, silent), { kind: "table" }, fragment("d", 1, { positionedFrame: {} }), fragment("e", 1)]])).toEqual(["1 2"]);
  });
  test("stand left of the column, whatever the indent", () => {
    const found = numberLines({ pages: [{ fragments: [{ ...fragment("a", 1, { box: { x: 290 }, indent: { left: 40 } }), lines: [{ id: "x", contentX: 300, baseline: 9, spans: [] }] }] }] } as never,
      sectionsOf(node("body", {}, p("a"), sect({ countBy: 1, distance: 200 })) as never));
    expect(found.get(0)!.get("x")!.gap).toBe(300 - 250 + 10);
  });

  const model = (...sections: Partial<Section>[]): DocModel => ({ defaults: {}, styles: [], lists: [], losses: new Set(), sections: sections.map((one) => ({ ...emptySection(), blocks: [paragraph("Bir"), paragraph("İki", { unnumbered: true })], ...one })) });
  const lines: LineNumbers = { every: 5, first: 10, distance: 300, restart: "newSection" };
  test("survive in DOCX and ODT", () => {
    for (const back of [readDocx(writeDocx(model({ lineNumbers: lines }))), readOdt(unzip(writeOdt(model({ lineNumbers: lines }))))]) {
      expect(back.sections[0]!.lineNumbers).toEqual(lines);
      expect(back.sections[0]!.blocks.map((block) => block.type === "paragraph" && Boolean(block.props.unnumbered))).toEqual([false, true]);
    }
  });
  test("a section without them stays so in ODT", () => {
    const back = readOdt(unzip(writeOdt(model({}, { lineNumbers: { every: 1, first: 1, restart: "newPage" } }))));
    expect(back.sections.map((section) => section.lineNumbers)).toEqual([undefined, { every: 1, first: 1, distance: undefined, restart: "newPage" }]);
  });
  test("white letters with a line of their own stay visible in ODT", () => {
    const files = unzip(writeDocx(model({ blocks: [paragraph("Beyaz")] })));
    const xml = new TextDecoder().decode(files["word/document.xml"]!).replace(/<w:r>(?=<w:t)|<w:r><w:t/, (start) => start.replace("<w:r>",
      `<w:r><w:rPr><w:color w:val="FFFFFF"/><w14:textOutline xmlns:w14="${W14}" w14:w="9525"><w14:solidFill/></w14:textOutline></w:rPr>`));
    expect(xml).toContain("textOutline");
    const block = readDocx(zip([...Object.entries({ ...files, "word/document.xml": new TextEncoder().encode(xml) })])).sections[0]!.blocks[0]!;
    expect(block.type === "paragraph" && block.children[0]).toMatchObject({ props: { color: "auto", outline: true } });
  });
  test("letters keep their effects in DOCX and ODT", () => {
    const doc = model({ blocks: [{ type: "paragraph", props: {}, children: [{ type: "text", text: "a", props: { outline: true, shadow: true } }, { type: "text", text: "b", props: { imprint: true } }] }] });
    for (const back of [readDocx(writeDocx(doc)), readOdt(unzip(writeOdt(doc)))]) {
      const block = back.sections[0]!.blocks[0]!;
      expect(block.type === "paragraph" && block.children).toMatchObject([{ props: { outline: true, shadow: true } }, { props: { imprint: true } }]);
    }
  });
});
