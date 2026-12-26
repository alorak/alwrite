// Gets out of damaged files what is still there: archives that were cut off,
// parts that are missing, XML that is not well formed or nests too deeply.

import { Inflate, strFromU8 } from "fflate";
import { MAX_UNPACKED, unzip } from "./bytes";
import { FormatError } from "./model";
import { escapeXml, tag, XML_HEAD } from "./xml";

type Files = Record<string, Uint8Array>;
const encoder = new TextEncoder();
const text = (bytes: Uint8Array) => bytes[0] === 0xff && bytes[1] === 0xfe ? new TextDecoder("utf-16le").decode(bytes)
  : bytes[0] === 0xfe && bytes[1] === 0xff ? new TextDecoder("utf-16be").decode(bytes) : new TextDecoder().decode(bytes);

/** `repaired` tells that something was wrong and may be missing now. */
export function unpack(bytes: Uint8Array): { files: Files; repaired: boolean } {
  let files: Files = {};
  let repaired = false;
  try { files = unzip(bytes); } catch (error) {
    if (error instanceof FormatError && error.code === "too-large") throw error;
    repaired = true;
  }
  const main = Object.hasOwn(files, "content.xml") || Object.keys(files).some((name) => /^\/?word\/[^/]+\.xml$/.test(name));
  if (repaired || !main) {
    const found = salvage(bytes);
    if (Object.keys(found).length > Object.keys(files).length) { files = { ...found, ...files }; repaired = true; }
  }
  const manifest = files["META-INF/manifest.xml"];
  const encrypted = manifest && /<manifest:encryption-data\b/.test(text(manifest));
  for (const name of Object.keys(files)) {
    if (!/\.(xml|rels)$/.test(name) || encrypted) continue;
    const xml = text(files[name]!);
    const mended = isSound(xml) ? null : mendXml(xml);
    if (mended === null) continue;
    repaired = true;
    if (mended) files[name] = encoder.encode(mended);
    else delete files[name];
  }
  return { files, repaired };
}

// ---- The archive -------------------------------------------------------------

const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50, DESCRIPTOR = 0x08074b50;

/**
 * Goes from file to file without the list at the end, which is lost first.
 * Skips over the contents of each file: an embedded workbook is an archive too,
 * and its files are not files of the document.
 */
function salvage(bytes: Uint8Array): Files {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const mark = (at: number) => at + 4 <= bytes.length ? view.getUint32(at, true) : 0;
  const find = (from: number, fits: (at: number) => boolean) => {
    let at = bytes.indexOf(0x50, from);
    while (at >= 0 && !fits(at)) at = bytes.indexOf(0x50, at + 1);
    return at;
  };
  const isEntry = (at: number) => mark(at) === LOCAL;
  const files: Files = {};
  let total = 0;
  for (let at = find(0, isEntry); at >= 0 && at + 30 <= bytes.length;) {
    const flags = view.getUint16(at + 6, true);
    const method = view.getUint16(at + 8, true);
    const size = view.getUint32(at + 18, true);
    const nameSize = view.getUint16(at + 26, true);
    const from = at + 30 + nameSize + view.getUint16(at + 28, true);
    if (from >= bytes.length) break;
    const name = strFromU8(bytes.subarray(at + 30, at + 30 + nameSize), !(flags & 0x0800));
    let to = from + size;
    if (flags & 8 || !(to === bytes.length || [LOCAL, CENTRAL, END].includes(mark(to)))) {
      // The size is not there or cannot be right. It may follow the data.
      to = find(from, (end) => mark(end) === DESCRIPTOR && end + 12 <= bytes.length && view.getUint32(end + 8, true) === end - from);
      if (to < 0) to = find(from, (end) => mark(end) === LOCAL || mark(end) === CENTRAL);
      if (to < 0) to = bytes.length;
    }
    at = find(to, isEntry);
    if (flags & 1 || !nameSize || name.endsWith("/") || Object.hasOwn(files, name)) continue;
    const data = method === 0 ? bytes.slice(from, to) : method === 8 ? inflate(bytes.subarray(from, to), MAX_UNPACKED - total) : null;
    if (!data?.length) continue;
    total += data.length;
    files[name] = data;
  }
  return files;
}

/** Everything up to the point where the data ends or stops making sense. */
function inflate(data: Uint8Array, limit: number): Uint8Array {
  const parts: Uint8Array[] = [];
  let size = 0;
  let done = false;
  const stream = new Inflate((part, final) => {
    size += part.length;
    if (size > limit) throw new FormatError("too-large");
    parts.push(part.slice());
    done = final;
  });
  try {
    for (let at = 0; at < data.length && !done; at += 512) stream.push(data.subarray(at, at + 512), false);
  } catch (error) {
    if (error instanceof FormatError) throw error;
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

// ---- XML ---------------------------------------------------------------------

const FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/;
const BAD_AMPERSAND = /&(?!(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-fA-F]{1,6});)/;
const TAG = /<(\/?)([^\s<>/="'&!?]+)((?:\s+[^\s<>/="']+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/y;
const ATTRIBUTE = /([^\s<>/="']+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/g;

/** Whether the editor can read it, in one pass over the text. */
function isSound(xml: string): boolean {
  if (FORBIDDEN.test(xml) || BAD_AMPERSAND.test(xml)) return false;
  const stack: string[] = [];
  let roots = 0;
  const declared = new Set(["xml", "xmlns"]);
  const used = new Set<string>();
  for (let at = xml.indexOf("<"); at >= 0; at = xml.indexOf("<", at)) {
    const next = xml[at + 1];
    if (next === "?") { at = xml.indexOf("?>", at); if (at < 0) return false; continue; }
    if (next === "!") {
      const mark = xml.startsWith("<!--", at) ? "-->" : xml.startsWith("<![CDATA[", at) && stack.length ? "]]>" : null;
      at = mark ? xml.indexOf(mark, at) : -1;
      if (at < 0) return false;
      continue;
    }
    TAG.lastIndex = at;
    const match = TAG.exec(xml);
    if (!match) return false;
    const [, close, name, attributes, empty] = match;
    if (close) { if (stack.pop() !== name) return false; }
    else {
      if (!stack.length && roots++) return false;
      const colon = name!.indexOf(":");
      if (colon > 0) used.add(name!.slice(0, colon));
      if (attributes) {
        const seen = new Set<string>();
        for (const [, key] of attributes.matchAll(ATTRIBUTE)) {
          if (seen.has(key!)) return false;
          seen.add(key!);
          const prefix = key!.indexOf(":");
          if (prefix > 0) { if (key!.startsWith("xmlns:")) declared.add(key!.slice(6)); else used.add(key!.slice(0, prefix)); }
        }
      }
      if (!empty) stack.push(name!);
    }
    at = TAG.lastIndex;
  }
  return !stack.length && roots === 1 && [...used].every((prefix) => declared.has(prefix));
}

const NAMESPACES: Record<string, string> = {
  w: "http://schemas.openxmlformats.org/wordprocessingml/2006/main", r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  wp: "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing", a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  pic: "http://schemas.openxmlformats.org/drawingml/2006/picture", mc: "http://schemas.openxmlformats.org/markup-compatibility/2006",
  m: "http://schemas.openxmlformats.org/officeDocument/2006/math", v: "urn:schemas-microsoft-com:vml", o: "urn:schemas-microsoft-com:office:office",
  w10: "urn:schemas-microsoft-com:office:word", w14: "http://schemas.microsoft.com/office/word/2010/wordml", w15: "http://schemas.microsoft.com/office/word/2012/wordml",
  wps: "http://schemas.microsoft.com/office/word/2010/wordprocessingShape", wpg: "http://schemas.microsoft.com/office/word/2010/wordprocessingGroup",
  wp14: "http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing",
};
const ENTITIES: Record<string, string> = { nbsp: "\u00a0", copy: "\u00a9", reg: "\u00ae", ndash: "\u2013", mdash: "\u2014", hellip: "\u2026", lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201c", rdquo: "\u201d", bull: "\u2022", euro: "\u20ac" };

/** Well-formed XML with whatever can be read of it; empty when that is nothing. */
export function mendXml(source: string): string {
  const entities = new Map(Object.entries(ENTITIES));
  // Short plain text only: entities that refer to files or to each other are how XML is attacked.
  for (const [, name, double, single] of source.matchAll(/<!ENTITY\s+([\w.-]+)\s+(?:"([^"<&%]{0,1000})"|'([^'<&%]{0,1000})')\s*>/g)) entities.set(name!, double ?? single ?? "");
  const clean = (value: string) => value.replace(new RegExp(FORBIDDEN, "g"), "").replace(/&(?:#(?:x([0-9a-f]+)|(\d+));|([\w.-]+);)?/gi, (whole, hex: string, decimal: string, name: string) => {
    if (hex || decimal) { const code = hex ? parseInt(hex, 16) : Number(decimal); return code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) && code !== 0xfffe && code !== 0xffff) ? whole : ""; }
    if (!name) return "&amp;";
    return /^(amp|lt|gt|quot|apos)$/.test(name) ? whole : escapeXml(entities.get(name) ?? "");
  });
  const out: string[] = [];
  const stack: string[] = [];
  const declared = new Set(["xml", "xmlns"]);
  const used = new Set<string>();
  let last = "";
  let root = -1;
  const close = () => {
    const name = stack.pop()!;
    // Word insists on a paragraph at the end of a cell.
    if (name === "w:tc" && last !== "w:p") out.push("<w:p/>");
    out.push(`</${name}>`);
    last = name;
  };
  let at = 0;
  while (at < source.length) {
    const open = source.indexOf("<", at);
    if (open !== at && stack.length) out.push(clean(source.slice(at, open < 0 ? undefined : open)).replaceAll(">", "&gt;"));
    if (open < 0) break;
    const skip = (mark: string) => { const to = source.indexOf(mark, open); at = to < 0 ? source.length : to + mark.length; };
    if (source.startsWith("<!--", open)) { skip("-->"); continue; }
    if (source.startsWith("<![CDATA[", open)) {
      skip("]]>");
      if (stack.length) out.push(escapeXml(source.slice(open + 9, source.startsWith("]]>", at - 3) ? at - 3 : at)));
      continue;
    }
    if (source[open + 1] === "?") { skip("?>"); continue; }
    if (source[open + 1] === "!") {
      const subset = source.indexOf("[", open);
      const plain = source.indexOf(">", open);
      if (subset > 0 && subset < plain) { skip("]"); at = Math.max(at, source.indexOf(">", at) + 1); } else skip(">");
      continue;
    }
    const match = /^<(\/?)([^\s<>/="'&!?]+)((?:[^<>"']|"[^"]*"|'[^']*')*)>/.exec(source.slice(open, open + 65536));
    if (!match) {
      // Not a tag, or one that was cut off.
      if (stack.length && source.indexOf(">", open) >= 0 && !/^<\/?[a-z]/i.test(source.slice(open, open + 3))) out.push("&lt;");
      const next = source.indexOf("<", open + 1);
      at = /^<\/?[a-z]/i.test(source.slice(open, open + 3)) ? (next < 0 ? source.length : next) : open + 1;
      continue;
    }
    at = open + match[0].length;
    const name = match[2]!;
    if (match[1]) {
      if (!stack.includes(name)) continue;
      while (stack.at(-1) !== name) close();
      close();
      if (!stack.length) break;
      continue;
    }
    const attributes = new Map<string, string>();
    for (const [, key, double, single, bare] of match[3]!.matchAll(ATTRIBUTE)) {
      if (!attributes.has(key!)) attributes.set(key!, clean(double ?? single ?? bare!.replace(/\/$/, "")).replaceAll("<", "&lt;").replaceAll('"', "&quot;"));
    }
    for (const key of [name, ...attributes.keys()]) {
      const colon = key.indexOf(":");
      if (key.startsWith("xmlns:")) declared.add(key.slice(6));
      else if (colon > 0) used.add(key.slice(0, colon));
    }
    if (root < 0) root = out.length;
    out.push(`<${name}${[...attributes].map(([key, value]) => ` ${key}="${value}"`).join("")}${match[3]!.endsWith("/") ? "/" : ""}>`);
    if (match[3]!.endsWith("/")) { last = name; if (!stack.length) break; }
    else { stack.push(name); last = ""; }
  }
  if (root < 0) return "";
  while (stack.length) close();
  const missing = [...used].filter((prefix) => !declared.has(prefix));
  if (missing.length) out[root] = out[root]!.replace(/\/?>$/, (end) => `${missing.map((prefix) => ` xmlns:${prefix}="${NAMESPACES[prefix] ?? `urn:alwrite:${prefix}`}"`).join("")}${end}`);
  return XML_HEAD + out.join("").replace(/<w:tr(?:\s[^>]*)?>(?:<w:trPr>(?:(?!<\/w:trPr>).)*<\/w:trPr>)?<\/w:tr>/gs, "").replace(/<w:tbl>(?:(?!<w:tr[ >]|<w:tbl>).)*?<\/w:tbl>/gs, "");
}

// ---- Missing parts -----------------------------------------------------------

const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.";
const PARTS: [RegExp, type: string, relation: string][] = [
  [/^word\/document\.xml$/, `${WORD}document.main+xml`, ""],
  ...["styles", "numbering", "settings", "fontTable", "footnotes", "endnotes", "comments", "webSettings"].map((name): [RegExp, string, string] => [new RegExp(`^word/${name}\\.xml$`), `${WORD}${name}+xml`, name]),
  [/^word\/header\d*\.xml$/, `${WORD}header+xml`, "header"], [/^word\/footer\d*\.xml$/, `${WORD}footer+xml`, "footer"],
  [/^word\/theme\/theme\d*\.xml$/, "application/vnd.openxmlformats-officedocument.theme+xml", "theme"],
];
const IMAGES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp", tif: "image/tiff", tiff: "image/tiff", emf: "image/x-emf", wmf: "image/x-wmf", svg: "image/svg+xml" };

/** Writes again what tells the other parts apart, if the damage took it. */
export function completeDocx(files: Files) {
  if (!files["word/document.xml"]) throw new FormatError("damaged", "no text");
  const names = Object.keys(files);
  const relations = (list: [type: string, target: string][]) => encoder.encode(XML_HEAD + tag("Relationships", { xmlns: "http://schemas.openxmlformats.org/package/2006/relationships" },
    ...list.map(([type, target], i) => tag("Relationship", { Id: `rIdNew${i + 1}`, Type: `${OFFICE}/${type}`, Target: target }))));
  const types = "[Content_Types].xml";
  if (!files[types]) {
    files[types] = encoder.encode(XML_HEAD + tag("Types", { xmlns: "http://schemas.openxmlformats.org/package/2006/content-types" },
      tag("Default", { Extension: "rels", ContentType: "application/vnd.openxmlformats-package.relationships+xml" }), tag("Default", { Extension: "xml", ContentType: "application/xml" }),
      ...Object.entries(IMAGES).map(([Extension, ContentType]) => tag("Default", { Extension, ContentType })),
      ...names.flatMap((name) => { const part = PARTS.find(([pattern]) => pattern.test(name)); return part ? [tag("Override", { PartName: `/${name}`, ContentType: part[1] })] : []; })));
  }
  if (!files["_rels/.rels"]) files["_rels/.rels"] = relations([["officeDocument", "word/document.xml"]]);
  const own = "word/_rels/document.xml.rels";
  if (!files[own]) files[own] = relations(names.flatMap((name) => { const part = PARTS.find(([pattern]) => pattern.test(name)); return part?.[2] ? [[part[2], name.slice(5)] as [string, string]] : []; }));
}

// ---- Depth -------------------------------------------------------------------

/** The editor reads 90 levels at most. */
const MAX_DEPTH = 88;
const ANY_TAG = /<(\/?)([^\s<>/!?]+)(?:[^<>"']|"[^"]*"|'[^']*')*?(\/?)>/g;

function depthOf(xml: string): number {
  let depth = 0;
  let most = 0;
  for (const [, close, , empty] of xml.matchAll(ANY_TAG)) {
    if (close) depth--;
    else { most = Math.max(most, depth + 1); if (!empty) depth++; }
  }
  return most;
}

const TABLE_PARTS = /^w:(?:tbl|tr|tc)$/;
const WRAPPERS = /^w:(?:smartTag|customXml|sdt|sdtContent)$/;
const SETTINGS = /^w:(?:tblPr|tblGrid|tblPrEx|trPr|tcPr|sdtPr|sdtEndPr|smartTagPr|customXmlPr)$/;

/** Takes the frame from tables below `tables` levels; what is written in them stays. */
function flatten(xml: string, tables: number, wrappers: boolean): string {
  let level = 0;
  let skipping = 0;
  const kept: { name: string; keep: boolean }[] = [];
  return xml.replace(/<!--[\s\S]*?-->/g, "").replace(/(<(\/?)([^\s<>/!?]+)(?:[^<>"']|"[^"]*"|'[^']*')*?(\/?)>)([^<]*)/g, (_, whole: string, close: string, name: string, empty: string, after: string) => {
    if (skipping) {
      if (close) skipping--; else if (!empty) skipping++;
      return skipping ? "" : after;
    }
    if (close) {
      const { keep } = kept.pop()!;
      if (name === "w:tbl") level--;
      return (keep ? whole : "") + after;
    }
    if (name === "w:tbl" && !empty) level++;
    const inside = level > tables;
    const parent = kept.at(-1);
    if (SETTINGS.test(name) && parent && !parent.keep) { if (!empty) { skipping = 1; return ""; } return after; }
    const keep = !((inside && TABLE_PARTS.test(name)) || (wrappers && WRAPPERS.test(name)));
    if (!empty) kept.push({ name, keep });
    return (keep ? whole : "") + after;
  });
}

/** True when something had to give way. */
export function limitDepth(files: Files): boolean {
  let changed = false;
  for (const name of Object.keys(files)) {
    if (!/^word\/(?:document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/.test(name)) continue;
    const xml = text(files[name]!);
    if (depthOf(xml) <= MAX_DEPTH) continue;
    let flat = xml;
    for (const [tables, wrappers] of [[20, false], [12, false], [12, true], [4, true], [0, true]] as const) {
      flat = flatten(xml, tables, wrappers);
      if (depthOf(flat) <= MAX_DEPTH) break;
    }
    files[name] = encoder.encode(flat);
    changed = true;
  }
  return changed;
}
