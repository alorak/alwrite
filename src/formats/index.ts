// The editor only knows DOCX. Everything else is turned into it when opened
// and, for OpenDocument, back again when saved.

import { unzip } from "./bytes";
import { prepareDocx, type Undo } from "./compat";
import { readDoc } from "./doc-read";
import { readDocx } from "./docx-read";
import { writeDocx } from "./docx-write";
import { FormatError, type Loss } from "./model";
import { readOdt } from "./odt-read";
import { writeOdt } from "./odt-write";
import { isOle } from "./ole";

export { FormatError, type Loss } from "./model";
export { hasPassword } from "./protection";
export { restoreDocx, unprotect, type Undo } from "./compat";
export type Format = "docx" | "doc" | "odt";

export interface Opened {
  format: Format;
  docx: Uint8Array;
  losses: Loss[];
  /** What was changed for the editor and has to be put back on saving. */
  undo: Undo | null;
  /** The author wants changes marked, which the editor cannot do. */
  tracked: boolean;
}

/** By content: files often have the wrong extension, such as DOCX files named .doc. */
export function detectFormat(bytes: Uint8Array): Format {
  if (isOle(bytes)) return "doc";
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 200));
  if (head.startsWith("PK")) {
    if (/mimetypeapplication\/vnd\.oasis\.opendocument\.text/.test(head)) return "odt";
    const names = Object.keys(unzip(bytes));
    if (names.includes("content.xml") && names.includes("META-INF/manifest.xml")) return "odt";
    if (names.includes("[Content_Types].xml") && names.some((name) => /^\/?word\//.test(name))) return "docx";
    throw new FormatError(names.length ? "unknown" : "damaged");
  }
  if (head.startsWith("{\\rt")) throw new FormatError("rtf");
  throw new FormatError("unknown");
}

export function openDocument(bytes: Uint8Array): Opened {
  const format = detectFormat(bytes);
  if (format === "docx") return { format, losses: [], ...prepareDocx(bytes) };
  try {
    const model = format === "doc" ? readDoc(bytes) : readOdt(bytes);
    return { format, docx: writeDocx(model), losses: [...model.losses], undo: null, tracked: false };
  } catch (error) {
    // Whatever goes wrong in a damaged file, the reader of the message can only do one thing about it.
    throw error instanceof FormatError ? error : new FormatError("damaged", String(error));
  }
}

export function docxToOdt(docx: Uint8Array): { bytes: Uint8Array; losses: Loss[] } {
  const model = readDocx(docx);
  return { bytes: writeOdt(model), losses: [...model.losses] };
}
