import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { docxToOdt, encryptOdt, encryptOffice, FormatError, openDocument } from "../src/formats";
import { readDocx } from "../src/formats/docx-read";
import { plainText } from "../src/formats/model";
import { readOle, writeOle } from "../src/formats/ole";

// LibreOffice wrote password.* from rapor.docx; the password is "alwrite".
const file = (name: string) => new Uint8Array(readFileSync(new URL(`fixtures/${name}`, import.meta.url)));
const text = (docx: Uint8Array) => readDocx(docx).sections.map((section) => plainText(section.blocks)).join("\n");
const code = (bytes: Uint8Array, password?: string) => { try { openDocument(bytes, password); } catch (error) { return (error as FormatError).code; } return "opened"; };
const start = text(file("rapor.docx")).slice(0, 200);

describe.each(["docx", "doc", "odt"])("a %s with a password", (format) => {
  const bytes = file(`password.${format}`);
  it("asks for it, refuses another one and opens", () => {
    expect(code(bytes)).toBe("password");
    expect(code(bytes, "Alwrite")).toBe("wrong-password");
    const opened = openDocument(bytes, "alwrite");
    expect(opened).toMatchObject({ format, secret: { password: "alwrite" }, repaired: false });
    expect(text(opened.docx).slice(0, 200)).toBe(start);
  });
});

it("documents are encrypted again with their password", () => {
  const secret = { password: "gizli ğüş 🙂" };
  const docx = file("rapor.docx");
  const first = encryptOffice(docx, secret);
  const second = encryptOffice(docx, secret);
  expect(first).not.toEqual(second);
  expect(code(second, "gizli")).toBe("wrong-password");
  expect(openDocument(second, secret.password).docx).toEqual(openDocument(docx).docx);
  const odt = encryptOdt(docxToOdt(docx).bytes, secret);
  expect(code(odt)).toBe("password");
  expect(code(odt, "gizli")).toBe("wrong-password");
  expect(text(openDocument(odt, secret.password).docx).slice(0, 200)).toBe(start);
});

it("compound files of every size read back the same", () => {
  // 9 MB needs a list of tables outside the header.
  for (const size of [0, 1, 64, 4095, 4096, 70_000, 9_000_000]) {
    const data = Uint8Array.from({ length: size }, (_, i) => (i * 31 + (i >> 8)) & 255);
    const small = Uint8Array.of(1, 2, 3);
    const streams = readOle(writeOle([["Big", data], ["a", small], ["Folder", [["inner", small]]], ["Zz", small]]));
    expect(streams.get("big")!().length).toBe(size);
    expect(Buffer.compare(streams.get("big")!(), data)).toBe(0);
    expect([streams.get("A")!(), streams.get("zz")!()]).toEqual([small, small]);
  }
});
