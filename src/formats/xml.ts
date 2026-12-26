// A small XML reader and writer. It behaves the same in the web view and in
// tests, keeps whitespace, and has no external entities or DTDs to abuse.

import { FormatError } from "./model";

export interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}
export type XmlNode = XmlElement | string;

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

const decode = (text: string): string => !text.includes("&") ? text
  : text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, entity: string) => {
    if (entity[0] !== "#") return NAMED[entity] ?? whole;
    const code = /^#x/i.test(entity) ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });

const ATTRIBUTE = /([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

export function parseXml(source: string | Uint8Array): XmlElement {
  const text = typeof source === "string" ? source : decodeBytes(source);
  const root: XmlElement = { name: "", attrs: {}, children: [] };
  const stack = [root];
  let at = 0;
  while (at < text.length) {
    const open = text.indexOf("<", at);
    const top = stack[stack.length - 1]!;
    if (open !== at) {
      const raw = open < 0 ? text.slice(at) : text.slice(at, open);
      if (stack.length > 1) top.children.push(decode(raw));
      if (open < 0) break;
    }
    if (text.startsWith("<!--", open)) {
      at = after(text, "-->", open);
    } else if (text.startsWith("<![CDATA[", open)) {
      const end = after(text, "]]>", open);
      top.children.push(text.slice(open + 9, end - 3));
      at = end;
    } else if (text[open + 1] === "?") {
      at = after(text, "?>", open);
    } else if (text[open + 1] === "!") {
      // A DOCTYPE. An internal subset may contain ">", so skip it as a whole.
      const subset = text.indexOf("[", open);
      const plain = text.indexOf(">", open);
      at = subset > 0 && subset < plain ? after(text, ">", text.indexOf("]", subset)) : plain + 1;
      if (at <= open) throw new FormatError("damaged", "doctype");
    } else if (text[open + 1] === "/") {
      const end = after(text, ">", open);
      if (stack.length < 2 || stack.pop()!.name !== text.slice(open + 2, end - 1).trim()) {
        throw new FormatError("damaged", "mismatched XML tag");
      }
      at = end;
    } else {
      const end = tagEnd(text, open);
      const closed = text[end - 1] === "/";
      const body = text.slice(open + 1, closed ? end - 1 : end);
      const space = body.search(/\s/);
      const element: XmlElement = { name: space < 0 ? body : body.slice(0, space), attrs: {}, children: [] };
      if (space >= 0) {
        for (const match of body.slice(space).matchAll(ATTRIBUTE)) {
          element.attrs[match[1]!] = decode(match[2] ?? match[3] ?? "");
        }
      }
      top.children.push(element);
      if (!closed) stack.push(element);
      if (stack.length > 2000) throw new FormatError("damaged", "XML nested too deeply");
      at = end + 1;
    }
  }
  const document = root.children.find((node): node is XmlElement => typeof node !== "string");
  if (!document || stack.length !== 1) throw new FormatError("damaged", "incomplete XML");
  return document;
}

function after(text: string, mark: string, from: number): number {
  const at = from < 0 ? -1 : text.indexOf(mark, from);
  if (at < 0) throw new FormatError("damaged", "incomplete XML");
  return at + mark.length;
}

/** The ">" that ends a tag; attribute values may contain one, too. */
function tagEnd(text: string, from: number): number {
  let quote = "";
  for (let at = from + 1; at < text.length; at++) {
    const char = text[at]!;
    if (quote) { if (char === quote) quote = ""; }
    else if (char === '"' || char === "'") quote = char;
    else if (char === ">") return at;
  }
  throw new FormatError("damaged", "incomplete XML tag");
}

function decodeBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder().decode(bytes);
}

export const isElement = (node: XmlNode): node is XmlElement => typeof node !== "string";
export const elements = (parent: XmlElement | undefined, name?: string): XmlElement[] =>
  (parent?.children.filter((node): node is XmlElement => isElement(node) && (!name || node.name === name))) ?? [];
export const child = (parent: XmlElement | undefined, name: string): XmlElement | undefined =>
  parent?.children.find((node): node is XmlElement => isElement(node) && node.name === name);

export function descendants(parent: XmlElement | undefined, name: string, found: XmlElement[] = []): XmlElement[] {
  for (const node of parent?.children ?? []) {
    if (!isElement(node)) continue;
    if (node.name === name) found.push(node);
    descendants(node, name, found);
  }
  return found;
}

export const textOf = (node: XmlNode): string =>
  typeof node === "string" ? node : node.children.map(textOf).join("");

// Characters that XML 1.0 cannot hold at all, not even escaped.
const FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

export const escapeXml = (text: string): string => text.replace(FORBIDDEN, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

type Value = string | number | boolean | undefined;

/** `tag("w:sz", {"w:val": 24})`; undefined attributes and children are left out. */
export function tag(name: string, attrs?: Record<string, Value> | null, ...children: (string | undefined | false)[]): string {
  let out = `<${name}`;
  for (const key in attrs) {
    const value = attrs[key];
    if (value !== undefined) out += ` ${key}="${escapeXml(String(value))}"`;
  }
  const body = children.filter(Boolean).join("");
  return body ? `${out}>${body}</${name}>` : `${out}/>`;
}

export const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
