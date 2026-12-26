// Word 6 and 95 documents. Their formatting is stored in a different way and
// is not read; the text is, which is what people look for in files that old.

import { Reader } from "./bytes";
import { FormatError, emptySection, paragraph, type DocModel } from "./model";

/** Windows code pages by primary language, for text that is not Western European. */
const CODE_PAGES: Record<number, string> = {
  0x1f: "windows-1254", 0x2c: "windows-1254", 0x19: "windows-1251", 0x22: "windows-1251", 0x02: "windows-1251", 0x23: "windows-1251",
  0x05: "windows-1250", 0x0e: "windows-1250", 0x15: "windows-1250", 0x18: "windows-1250", 0x1a: "windows-1250", 0x1b: "windows-1250",
  0x24: "windows-1250", 0x08: "windows-1253", 0x0d: "windows-1255", 0x01: "windows-1256", 0x29: "windows-1256",
  0x25: "windows-1257", 0x26: "windows-1257", 0x27: "windows-1257", 0x2a: "windows-1258",
  0x11: "shift_jis", 0x12: "euc-kr",
};

/** …and by the character sets of the fonts, which tell more when present. */
const CHARSETS: Record<number, string> = { 161: "windows-1253", 162: "windows-1254", 177: "windows-1255", 178: "windows-1256",
  186: "windows-1257", 204: "windows-1251", 238: "windows-1250", 128: "shift_jis", 129: "euc-kr", 134: "gbk", 136: "big5" };

export const isOldWord = (magic: number) => magic === 0xa5dc || magic === 0xa59b || magic === 0xa59c || magic === 0xa697 || magic === 0xa698 || magic === 0xa699;

export function readOldDoc(doc: Reader): DocModel {
  const flags = doc.u16(10);
  if (flags & 0x0100) throw new FormatError("encryption");
  const from = doc.u32(0x18);
  const length = Math.min(doc.u32(0x34), doc.length - from);
  if (length <= 0) throw new FormatError("damaged", "no text");
  const page = CODE_PAGES[doc.u16(6) & 0x3ff] ?? fontCodePage(doc) ?? "windows-1252";
  const text = new TextDecoder(page).decode(flags & 4 ? pieces(doc, length) ?? doc.slice(from, length) : doc.slice(from, length));
  const section = emptySection();
  section.blocks = withoutFieldCodes(text).replace(/\x07\x07/g, "\r").replace(/\x07/g, "\t").replace(/\x0b/g, "\n")
    .replace(/\x1e/g, "\u2011").replace(/[\x00-\x08\x0e-\x1f]/g, "").replace(/\r$/, "")
    .split(/[\r\x0c]/).map((line) => paragraph(line));
  return {
    defaults: { font: "Times New Roman", size: 24 }, styles: [], lists: [], sections: [section], losses: new Set(["formatting"]),
  };
}

function fontCodePage(doc: Reader): string | undefined {
  try {
    const start = doc.u32(0xd0);
    const end = start + Math.min(doc.u32(0xd4), 65536);
    for (let at = start + 2; at + 5 < end; at += doc.u8(at) + 1) {
      const page = CHARSETS[doc.u8(at + 4)];
      if (page) return page;
    }
  } catch { /* No usable font table: Western European it is. */ }
  return undefined;
}

/** The text of a "fast saved" file lies in pieces all over it. */
function pieces(doc: Reader, length: number): Uint8Array | null {
  try {
    let at = doc.u32(0x160);
    while (doc.u8(at) === 1) at += 3 + doc.u16(at + 1);
    if (doc.u8(at) !== 2) return null;
    const count = (doc.u32(at + 1) - 4) / 12;
    at += 5;
    const text = new Uint8Array(length);
    for (let i = 0; i < count; i++) {
      const from = doc.u32(at + 4 * i);
      const to = Math.min(length, doc.u32(at + 4 * i + 4));
      if (to > from) text.set(doc.slice(doc.u32(at + 4 * (count + 1) + 8 * i + 2), to - from), from);
    }
    return text;
  } catch { return null; }
}

function withoutFieldCodes(text: string): string {
  let out = "";
  const fields: boolean[] = [];
  for (const char of text) {
    if (char === "\x13") fields.push(false);
    else if (char === "\x14" && fields.length) fields[fields.length - 1] = true;
    else if (char === "\x15") fields.pop();
    else if (fields.every(Boolean)) out += char;
  }
  return out;
}
