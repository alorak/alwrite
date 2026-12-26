// What a DOCX file needs before the editor can work with it, and the way back.
// Whatever is changed here is either undone on saving or has no meaning in Word.

import { unzip, zip } from "./bytes";
import { liftProtection, removeProtection, restoreProtection, SETTINGS, type Files } from "./protection";

/** What saving has to put back. */
export interface Undo {
  protection: string | null;
  /** Style ids of the file by the ones the editor sees. */
  styles: Map<string, string>;
  /** Relationships as the file states them, by their part. */
  links: Map<string, string[]>;
}

const STYLES = "word/styles.xml";
const text = (part: Uint8Array) => new TextDecoder().decode(part);
const bytes = (xml: string) => new TextEncoder().encode(xml);
const parts = (files: Files) => Object.keys(files).filter((name) => /^word\/[^/]+\.xml$/.test(name));
export const pack = (files: Files) => zip(Object.entries(files).map(([name, part]) => [name, part, /\.(png|jpe?g|gif)$/i.test(name)]));

function edit(files: Files, name: string, change: (xml: string) => string): boolean {
  const before = text(files[name]!);
  const after = change(before);
  if (after !== before) files[name] = bytes(after);
  return after !== before;
}

/**
 * Word names the ids of its own styles in the language it runs in ("DipnotMetni"),
 * while their names stay English. The editor looks for the English ids.
 */
const BUILT_IN = new Map<string, string>([
  ...Array.from({ length: 9 }, (_, i) => [[`heading ${i + 1}`, `Heading${i + 1}`], [`toc ${i + 1}`, `TOC${i + 1}`]] as const).flat(),
  ["title", "Title"], ["subtitle", "Subtitle"], ["quote", "Quote"], ["caption", "Caption"], ["no spacing", "NoSpacing"],
  ["header", "Header"], ["footer", "Footer"], ["toc heading", "TOCHeading"], ["list paragraph", "ListParagraph"],
  ["hyperlink", "Hyperlink"], ["followedhyperlink", "FollowedHyperlink"], ["placeholder text", "PlaceholderText"],
  ["footnote text", "FootnoteText"], ["footnote reference", "FootnoteReference"],
  ["endnote text", "EndnoteText"], ["endnote reference", "EndnoteReference"],
  ["annotation text", "CommentText"], ["annotation reference", "CommentReference"],
  ["table grid", "TableGrid"], ["normal table", "TableNormal"], ["default paragraph font", "DefaultParagraphFont"],
] as const);

function localStyles(xml: string): Map<string, string> {
  const ids = new Map<string, string>();
  for (const [, tag, name] of xml.matchAll(/<w:style\b([^>]*)>\s*<w:name w:val="([^"]*)"/g)) {
    const id = /\sw:styleId="([^"]*)"/.exec(tag!)?.[1];
    if (id) ids.set(id, name!);
  }
  const found = new Map<string, string>();
  for (const [id, name] of ids) {
    const english = BUILT_IN.get(name.toLowerCase());
    if (english && english !== id && !ids.has(english) && !found.has(english)) found.set(english, id);
  }
  return found;
}

const STYLE_IDS = /(<w:(?:pStyle|rStyle|tblStyle|basedOn|next|link|styleLink|numStyleLink|clickAndTypeStyle|defaultTableStyle)\s+w:val="|<w:style\s(?:[^>]*\s)?w:styleId=")([^"]*)/g;

function renameStyles(files: Files, names: ReadonlyMap<string, string>) {
  if (!names.size) return;
  for (const name of parts(files)) edit(files, name, (xml) => xml.replace(STYLE_IDS, (_, start: string, id: string) => start + (names.get(id) ?? id)));
}

const RELATIONSHIP = /<Relationship\s[^>]*>/g;
const attribute = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`).exec(tag)?.[1];

/**
 * One reference to a part that is not in the file, such as a picture Word could not
 * find, and the editor refuses every change. As an external target it does not mind.
 */
function looseLinks(files: Files): Undo["links"] {
  const names = new Set(Object.keys(files).map((name) => name.toLowerCase()));
  const found: Undo["links"] = new Map();
  for (const part of Object.keys(files).filter((name) => /(^|\/)_rels\/[^/]*\.rels$/.test(name))) {
    const folder = part.replace(/_rels\/[^/]*$/, "");
    edit(files, part, (xml) => xml.replace(RELATIONSHIP, (tag) => {
      const target = attribute(tag, "Target");
      if (target === undefined || /\sTargetMode\s*=\s*["']External/.test(tag)) return tag;
      let path = target.replaceAll("&amp;", "&");
      try { path = decodeURIComponent(new URL(path, `part:///${folder}`).pathname.slice(1)); } catch { /* stays as written */ }
      if (!target.startsWith("#") && names.has(path.toLowerCase())) return tag;
      found.set(part, [...(found.get(part) ?? []), tag]);
      return tag.replace(/\sTargetMode\s*=\s*["'][^"']*["']/, "").replace(/\s*\/?>$/, (end) => ` TargetMode="External"${end}`);
    }));
  }
  return found;
}

function restoreLinks(files: Files, links: Undo["links"]) {
  for (const [part, tags] of links) {
    if (!files[part]) continue;
    const originals = new Map(tags.map((tag) => [attribute(tag, "Id"), tag]));
    edit(files, part, (xml) => xml.replace(RELATIONSHIP, (tag) => {
      const original = originals.get(attribute(tag, "Id"));
      return original && attribute(original, "Target") === attribute(tag, "Target") ? original : tag;
    }));
  }
}

const TRACKED = /<w:trackRevisions(?:\s+w:val="(?:1|true|on)")?\s*\/>|<w:documentProtection\s(?=[^>]*w:edit="trackedChanges")(?=[^>]*w:enforcement="(?:1|true|on)")/;

/** `undo` is null when saving has nothing to put back; a file that is fine stays the same bytes. */
export function prepareDocx(docx: Uint8Array, files: Files = unzip(docx)): { docx: Uint8Array; undo: Undo | null; tracked: boolean } {
  let changed = false;
  for (const name of parts(files)) {
    // Word 2008 and 2011 for Mac write "mv:*" there, which stops the editor from opening the file.
    changed = edit(files, name, (xml) => xml.replace(/<(?![?!])[^>]*>/, (root) => root.replace(/\s[\w.-]+:(?:PreserveAttributes|PreserveElements|ProcessContent)="[^"]*\*[^"]*"/g, ""))) || changed;
    // Nothing can be typed anywhere as long as one of these has no paragraph.
    if (/^word\/(header|footer)\d*\.xml$/.test(name)) changed = edit(files, name, (xml) => xml.replace(/(<w:(hdr|ftr)\b[^>]*?)(?:\/>|>\s*<\/w:\2>)\s*$/, "$1><w:p/></w:$2>")) || changed;
    if (name === "word/document.xml") changed = edit(files, name, (xml) => /<w:(p|tbl|sdt|altChunk)[\s/>]/.test(xml) ? xml : xml.replace(/<w:body>|<w:body\/>/, (body) => body === "<w:body>" ? "<w:body><w:p/>" : "<w:body><w:p/></w:body>")) || changed;
  }
  const styles = files[STYLES] ? localStyles(text(files[STYLES])) : new Map<string, string>();
  renameStyles(files, new Map([...styles].map(([english, local]) => [local, english])));
  const links = looseLinks(files);
  const protection = liftProtection(files);
  const tracked = Boolean(files[SETTINGS] && TRACKED.test(text(files[SETTINGS])));
  const undo = styles.size || links.size || protection ? { protection, styles, links } : null;
  return { docx: changed || undo ? pack(files) : docx, undo, tracked };
}

/** The document as its file has it, with everything the user changed. */
export function restoreDocx(docx: Uint8Array, undo: Undo): Uint8Array {
  const files = unzip(docx);
  if (undo.protection) restoreProtection(files, undo.protection);
  renameStyles(files, undo.styles);
  restoreLinks(files, undo.links);
  return pack(files);
}

const addLast = (xml: string, root: string, element: string) =>
  xml.replace(new RegExp(`(<${root}\\b[^>]*?)/>\\s*$`), `$1></${root}>`).replace(new RegExp(`</${root}>\\s*$`), () => `${element}</${root}>`);

// What may stand before it in the settings; Word minds the order.
const BEFORE_TRACKING = "writeProtection view zoom removePersonalInformation removeDateAndTime doNotDisplayPageBoundaries displayBackgroundShape printPostScriptOverText printFractionalCharacterWidth printFormsData embedTrueTypeFonts embedSystemFonts saveSubsetFonts saveFormsData mirrorMargins alignBordersAndEdges bordersDoNotSurroundHeader bordersDoNotSurroundFooter gutterAtTop hideSpellingErrors hideGrammaticalErrors activeWritingStyle proofState formsDesign attachedTemplate linkStyles stylePaneFormatFilter stylePaneSortMethod documentType mailMerge revisionView".split(" ");

/** Tells Word, too, whether changes are to be marked from now on. */
export function trackChanges(docx: Uint8Array, on: boolean): Uint8Array {
  const files = unzip(docx);
  if (!files[SETTINGS]) {
    const relations = "word/_rels/document.xml.rels";
    if (!on || !files["word/document.xml"]) return docx;
    files[SETTINGS] = bytes(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>`);
    files[relations] ??= bytes(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`);
    edit(files, relations, (xml) => addLast(xml, "Relationships", `<Relationship Id="alwriteSettings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>`));
    edit(files, "[Content_Types].xml", (xml) => addLast(xml, "Types", `<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>`));
  }
  edit(files, SETTINGS, (xml) => {
    const without = xml.replace(/<w:trackRevisions\b[^>]*?(?:\/>|>\s*<\/w:trackRevisions>)/g, "");
    if (!on) return without;
    const open = without.replace(/(<w:settings\b[^>]*?)\/>/, "$1></w:settings>");
    const at = /<w:settings\b[^>]*>/.exec(open)!;
    let end = at.index + at[0].length;
    for (const name of BEFORE_TRACKING) {
      const found = [...open.matchAll(new RegExp(`<w:${name}\\b(?:[^>]*/>|[^>]*>[\\s\\S]*?</w:${name}>)`, "g"))].at(-1);
      if (found) end = Math.max(end, found.index + found[0].length);
    }
    return `${open.slice(0, end)}<w:trackRevisions/>${open.slice(end)}`;
  });
  return pack(files);
}

export function unprotect(docx: Uint8Array): Uint8Array {
  const files = unzip(docx);
  removeProtection(files);
  return pack(files);
}
