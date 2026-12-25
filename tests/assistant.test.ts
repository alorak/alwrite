import { readFileSync } from "node:fs";
import { createServerAutomationHost } from "@docx-editor.dev/core/automation";
import { beforeEach, describe as group, expect, test } from "vitest";
import { compare, hunks } from "../src/ai/diff";
import { describe, describeChanges, DocumentReader, Editing, preview, type Execute, type Snapshot } from "../src/ai/document";
import { checkSuggestion, extractSuggestion, withoutThoughts, type Edit } from "../src/ai/edits";

const file = new Uint8Array(readFileSync(new URL("fixtures/rapor.docx", import.meta.url)));

group("comparing", () => {
  const rebuild = (before: string, after: string) => {
    let text = before;
    for (const { start, end, text: added } of hunks(before, after).reverse()) text = text.slice(0, start) + added + text.slice(end);
    return text;
  };
  test("changes only the words that differ", () => {
    expect(compare("Toplam 120 lira ödendi.", "Toplam 150 lira ödendi.")).toEqual([
      { kind: "same", text: "Toplam " }, { kind: "remove", text: "120" }, { kind: "add", text: "150" }, { kind: "same", text: " lira ödendi." },
    ]);
  });
  test.each([
    ["", "yeni"], ["eski", ""], ["bir iki üç dört", "bir ikinci üç beş dört"], ["aynı", "aynı"], ["a b c", "c b a"], ["Şu iş, bitti!", "Şu işler bitti."],
  ])("%j becomes %j", (before, after) => expect(rebuild(before, after)).toBe(after));
  test("pictures and notes stay even when the new text leaves them out", () => {
    expect(rebuild("Bir metin\uFFFC burada", "Başka metin burada")).toBe("Başka metin\uFFFC burada");
    expect(rebuild("\fEski başlık", "Yeni")).toBe("\fYeni");
    expect(rebuild("Bir", "Bir\uFFFC iki")).toBe("Bir iki");
  });
});

group("the document", () => {
  let execute: Execute;
  let reader: DocumentReader;
  let snapshot: Snapshot;
  beforeEach(() => {
    const opened = createServerAutomationHost(file);
    if (!opened.ok) throw new Error("not opened");
    execute = (request) => opened.host.execute(request);
    reader = new DocumentReader(execute);
    snapshot = reader.read();
  });
  const id = (text: string) => [...snapshot.blocks.values()].find((block) => block.text.includes(text))!.id;
  const change = (...edits: Edit[]) => { const editing = new Editing(execute, snapshot); edits.forEach((edit) => editing.apply(edit)); return reader.read(); };

  test("is described with paragraphs, tables, headers and styles", () => {
    const text = describe(snapshot);
    expect(text).toContain("P1 [heading 1] Çalışma Raporu");
    expect(text).toMatch(/T1 table, 3 rows\n {2}row 1: P\d+ Ürün \| P\d+ Adet \| P\d+ Tutar/);
    expect(text).toMatch(/header P\d+ Üst bilgi: Örnek A\.Ş\./);
    expect(text).toContain("heading 2");
    expect(text.match(/Defter/g)).toHaveLength(1);
  });

  test("names stay the same and later messages carry only the changes", () => {
    expect(describeChanges(snapshot, reader.read())).toBeNull();
    const after = change({ action: "replace", block: id("Birinci madde"), text: "İlk madde" });
    expect(describeChanges(snapshot, after)).toBe(`<document_changes>\nnow: ${id("Birinci madde")} İlk madde\n</document_changes>`.replace("İlk", after.lines.get(id("Birinci madde"))!.includes("[") ? "[List Paragraph] İlk" : "İlk"));
  });

  test("a replacement keeps notes and the rest of the paragraph", () => {
    const block = id("Bu belge");
    const after = change({ action: "replace", block, find: "eğik", text: "italik" });
    expect(after.blocks.get(block)!.text).toBe(snapshot.blocks.get(block)!.text.replace("eğik", "italik"));
    const whole = change({ action: "replace", block: id("Araya giren"), text: "Araya giren iki satır" });
    expect(whole.blocks.get(id("Araya giren"))!.text).toBe("Araya giren iki satır");
  });

  test("new paragraphs come in order and get their style", () => {
    const after = change({ action: "insert", block: id("Araya giren"), position: "after", text: "Yeni bölüm\nİkinci", style: "Heading 2" });
    const lines = [...after.lines.values()];
    const at = lines.findIndex((line) => line.includes("Araya giren"));
    expect(lines[at + 1]).toMatch(/\[heading 2\] Yeni bölüm$/);
    expect(lines[at + 2]).toMatch(/^P\d+ İkinci$/);
    expect(describeChanges(snapshot, after)).toContain("new, after");
  });

  test("text after a heading is not a heading", () => {
    const after = change({ action: "insert", block: id("Yapılacaklar"), text: "Giriş" });
    expect([...after.lines.values()].find((line) => line.endsWith("Giriş"))).not.toContain("[heading");
  });

  test("paragraphs, rows and tables can be removed", () => {
    const block = id("Araya giren");
    expect(change({ action: "delete", block }).blocks.has(block)).toBe(false);
    expect(change({ action: "delete_row", table: "T1", row: 1 }).tables.get("T1")!.rows).toHaveLength(2);
    expect(change({ action: "delete_table", table: "T1" }).tables.size).toBe(0);
  });

  test("a new table can grow", () => {
    const after = change({ action: "insert_table", block: id("Araya giren"), rows: [["Ad", "Not"], ["Ayşe"]] });
    expect(after.tables.size).toBe(2);
    const added = [...after.tables.keys()].find((name) => name !== "T1")!;
    new Editing(execute, after).apply({ action: "insert_row", table: added, row: 1, cells: ["Can", "90"] });
    const editing = new Editing(execute, reader.read());
    for (const name of ["Efe", "Ece"]) editing.apply({ action: "insert_row", table: added, cells: [name] });
    const cells = reader.read().tables.get(added)!.rows.map((row) => row.cells.map((cell) => cell.map((part) => part.text).join()));
    expect(cells).toEqual([["Ad", "Not"], ["Can", "90"], ["Ayşe", ""], ["Efe", ""], ["Ece", ""]]);
  });

  test("several changes of one suggestion do not get in each other's way", () => {
    const block = id("Bu belge");
    const list = id("Birinci madde");
    const after = change(
      { action: "replace", block, find: "kalın", text: "koyu" },
      { action: "replace", block, find: "renkli", text: "boyalı" },
      { action: "insert", block: list, text: "A" }, { action: "insert", block: list, text: "B\nC" },
      { action: "delete_row", table: "T1", row: 1 }, { action: "replace", block: id("Defter"), text: "Kalem" }, { action: "delete_row", table: "T1", row: 3 },
    );
    expect(after.blocks.get(block)!.text).toContain("koyu, eğik");
    expect(after.blocks.get(block)!.text).toContain("boyalı yazı");
    const texts = [...after.blocks.values()].map((entry) => entry.text);
    expect(texts.slice(texts.indexOf("Birinci madde"), texts.indexOf("İkinci madde"))).toEqual(["Birinci madde", "A", "B", "C"]);
    expect(after.tables.get("T1")!.rows.map((row) => row.cells[0]![0]!.text)).toEqual(["Kalem"]);
  });

  test("bold and underline apply to a part of a paragraph", () => {
    const block = id("Araya giren");
    change({ action: "format", block, find: "giren", bold: true, underline: true });
    const handle = snapshot.blocks.get(block)!.handle;
    const font = (start: number, end: number) => execute({ operations: [{ op: "getFont", span: { start: { paragraph: handle, offset: start }, end: { paragraph: handle, offset: end } } }] })!.results[0];
    expect(JSON.stringify(font(6, 11))).toContain('"bold":true');
    expect(JSON.stringify(font(0, 5))).not.toContain('"bold":true');
  });

  test("says why something is not possible and leaves the document alone", () => {
    const block = id("Araya giren");
    expect(() => preview(snapshot, { action: "replace", block: "P999", text: "x" })).toThrow("P999");
    expect(() => preview(snapshot, { action: "replace", block, find: "yok", text: "x" })).toThrow("yok");
    expect(() => new Editing(execute, snapshot).apply({ action: "style", block, style: "Olmayan" })).toThrow("Olmayan");
    change({ action: "replace", block, text: "Kullanıcı yazdı" });
    expect(() => new Editing(execute, snapshot).apply({ action: "replace", block, text: "Başka" })).toThrow("changed");
    expect(reader.read().blocks.get(block)!.text).toBe("Kullanıcı yazdı");
  });
});

group("answers of a model", () => {
  test("only complete suggestions count", () => {
    expect(checkSuggestion({ summary: "s", edits: [{ action: "replace", block: "P1", text: "" }] })).toEqual({ summary: "s", edits: [{ action: "replace", block: "P1", text: "" }] });
    expect(checkSuggestion('{"summary":"s","edits":[{"action":"delete","block":"P2","find":"","row":null}]}')!.edits).toEqual([{ action: "delete", block: "P2" }]);
    for (const edits of [[], [{ action: "replace", block: "P1" }], [{ action: "fly" }], [{ action: "insert_table", block: "P1", rows: [] }], [{ action: "format", block: "P1" }], [null], [{ action: "insert_row", table: "T1", cells: [1] }]]) {
      expect(checkSuggestion({ summary: "", edits })).toBeNull();
    }
    expect(checkSuggestion('{"summary":"s","edits":[{"action"')).toBeNull();
  });
  test("calls written into the text are found", () => {
    const call = '{"summary":"s","edits":[{"action":"delete","block":"P1"}]}';
    expect(extractSuggestion(`Tamam.\n<tool_call>{"name":"propose_edits","arguments":${call}}</tool_call>`)).toEqual({ text: "Tamam.", input: call });
    expect(extractSuggestion(`Öneri:\n\`\`\`json\n${call}\n\`\`\``)!.text).toBe("Öneri:");
    expect(extractSuggestion("Yalnızca { metin }")).toBeNull();
    expect(withoutThoughts("<think>hmm</think>\nMerhaba")).toBe("Merhaba");
    expect(withoutThoughts("<think>sürüyor")).toBe("");
  });
});
