// Word can protect a document and still leave parts of it open to everyone:
// templates of universities and offices are made that way. The editor knows the
// protection but not the open parts and refuses every change. So while such a
// document is open, its protected parts sit in locked content controls, which the
// editor does respect, and the protection itself rests. Saving puts back what was there.

const TAG = "alwrite-protected";
const OPEN = `<w:sdt><w:sdtPr><w:tag w:val="${TAG}"/><w:lock w:val="sdtContentLocked"/></w:sdtPr><w:sdtContent>`;
const CLOSE = "</w:sdtContent></w:sdt>";
const NAMESPACE = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
export const SETTINGS = "word/settings.xml";
const PROTECTION = /<w:documentProtection\b[^>]*?(?:\/>|>\s*<\/w:documentProtection>)/;

const text = (part: Uint8Array) => new TextDecoder().decode(part);
const bytes = (xml: string) => new TextEncoder().encode(xml);

/** An element and where it stands in the text, so that everything around it stays as it is. */
interface Node { name: string; tag: string; start: number; end: number; inner: number; innerEnd: number; children: Node[] }

const TOKENS = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(\/?)([^\s/>!]+)(?:"[^"]*"|'[^']*'|[^"'>])*>/g;

function parse(xml: string): Node | null {
  const root: Node = { name: "", tag: "", start: 0, end: xml.length, inner: 0, innerEnd: xml.length, children: [] };
  const stack = [root];
  for (const match of xml.matchAll(TOKENS)) {
    const [tag, slash, name] = match;
    if (!name) continue;
    const end = match.index + tag.length;
    if (slash) {
      const node = stack.pop()!;
      if (node.name !== name) return null;
      node.innerEnd = match.index;
      node.end = end;
    } else {
      const node: Node = { name, tag, start: match.index, end, inner: end, innerEnd: end, children: [] };
      stack[stack.length - 1]!.children.push(node);
      if (!tag.endsWith("/>")) stack.push(node);
    }
  }
  return stack.length === 1 ? root.children[0] ?? null : null;
}

const attribute = (node: Node, name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`).exec(node.tag)?.[1];

type State = "none" | "open" | "locked" | "mixed";
const join = (a: State, b: State): State => (a === "none" || a === b ? b : b === "none" ? a : "mixed");

/** Where the protected parts begin and end; null when nothing is open to everyone. */
function protectedParts(root: Node): [number, number][] {
  const ranges = new Set<string>();
  const states = new Map<Node, State>();
  const here = (): State => (ranges.size ? "open" : "locked");
  const visit = (node: Node): State => {
    let state: State = "none";
    if (node.name === "w:permStart") {
      if (attribute(node, "w:edGrp") === "everyone") ranges.add(attribute(node, "w:id") ?? "");
    } else if (node.name === "w:permEnd") ranges.delete(attribute(node, "w:id") ?? "");
    else if (node.name === "w:r") state = here();
    else {
      for (const child of node.children) state = join(state, visit(child));
      // A paragraph is as open as its end, but an open part inside it stays open.
      if (node.name === "w:p" && state !== "mixed") state = join(state, here());
    }
    states.set(node, state);
    return state;
  };
  visit(root);

  const parts: [number, number][] = [];
  const collect = (parent: Node) => {
    let first: Node | null = null;
    let last: Node | null = null;
    const finish = () => {
      if (first && last) parts.push([first.start, last.end]);
      first = last = null;
    };
    // Rows and cells cannot be wrapped, only what is in the cells.
    const wrappable = !["w:tbl", "w:tr", "w:sdt"].includes(parent.name);
    for (const child of parent.children) {
      const state = states.get(child)!;
      if (state === "none") continue;
      if (state === "locked" && wrappable) {
        first ??= child;
        last = child;
        continue;
      }
      finish();
      if (state !== "open") collect(child);
    }
    finish();
  };
  collect(root);
  return parts;
}

/** The parts of a document by their name in the package. */
export type Files = Record<string, Uint8Array>;
const stories = (files: Files) => Object.keys(files).filter((name) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(name));

/**
 * The protection as the file states it, for `restoreProtection`. Null, with nothing
 * changed, when there is none or when no part is open to everyone.
 */
export function liftProtection(files: Files): string | null {
  const settings = files[SETTINGS] ? text(files[SETTINGS]) : "";
  const protection = PROTECTION.exec(settings)?.[0];
  if (!protection || !/\sw:enforcement="(1|true|on)"/.test(protection) || !/\sw:edit="(readOnly|comments)"/.test(protection)) return null;

  const changed: Files = {};
  let open = false;
  for (const name of stories(files)) {
    const xml = text(files[name]!);
    const root = xml.includes(`xmlns:w="${NAMESPACE}"`) ? parse(xml) : null;
    const body = name === "word/document.xml" ? root?.children.find((node) => node.name === "w:body") : root;
    if (!body) return null;
    open ||= /<w:permStart\b[^>]*\sw:edGrp="everyone"/.test(xml);
    let out = "";
    let at = 0;
    for (const [start, end] of protectedParts(body)) {
      out += xml.slice(at, start) + OPEN + xml.slice(start, end) + CLOSE;
      at = end;
    }
    changed[name] = bytes(out + xml.slice(at));
  }
  if (!open) return null;
  changed[SETTINGS] = bytes(settings.replace(protection, () => protection.replace(/(\sw:enforcement=)"[^"]*"/, '$1"0"')));
  Object.assign(files, changed);
  return protection;
}

export function restoreProtection(files: Files, protection: string) {
  files[SETTINGS] = bytes(text(files[SETTINGS]!).replace(PROTECTION, () => protection));
  for (const name of stories(files)) files[name] = bytes(unwrap(text(files[name]!)));
}

/** Whether Word asks for a password before it lifts this protection. */
export const hasPassword = (protection: string) => /\sw:(?:hash|hashValue)="[^"]/.test(protection);

/** Without protection, as after "Stop Protection" in Word. */
export function removeProtection(files: Files) {
  files[SETTINGS] = bytes(text(files[SETTINGS]!).replace(PROTECTION, ""));
}

function unwrap(xml: string): string {
  const root = parse(xml);
  if (!root) return xml;
  let out = "";
  let at = 0;
  const visit = (node: Node) => {
    const properties = node.name === "w:sdt" && node.children.find((child) => child.name === "w:sdtPr");
    const mine = properties && properties.children.some((child) => child.name === "w:tag" && attribute(child, "w:val") === TAG);
    const content = mine && node.children.find((child) => child.name === "w:sdtContent");
    if (content) {
      out += xml.slice(at, node.start);
      at = content.inner;
    }
    node.children.forEach(visit);
    if (content) {
      out += xml.slice(at, content.innerEnd);
      at = node.end;
    }
  };
  visit(root);
  return out + xml.slice(at);
}
