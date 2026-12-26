// The editor only knows DOCX. Everything else is turned into it when opened
// and, for OpenDocument, back again when saved.

import { unzip } from "./bytes";
import { pack, prepareDocx, type Undo } from "./compat";
import { decryptDoc, decryptOdt, decryptOffice, isEncryptedOdt, isEncryptedOffice, type Secret } from "./crypto";
import { readDoc } from "./doc-read";
import { readDocx } from "./docx-read";
import { writeDocx } from "./docx-write";
import { FormatError, type DocModel, type Loss } from "./model";
import { readOdt } from "./odt-read";
import { writeOdt } from "./odt-write";
import { isOle, readOle } from "./ole";
import { completeDocx, limitDepth, unpack } from "./recover";

export { FormatError, type Loss } from "./model";
export { hasPassword } from "./protection";
export { restoreDocx, trackChanges, unprotect, type Undo } from "./compat";
export { encryptOdt, encryptOffice, type Secret } from "./crypto";
type Files = Record<string, Uint8Array>;
export type Format = "docx" | "doc" | "odt";

export interface Opened {
  format: Format;
  docx: Uint8Array;
  losses: Loss[];
  /** What was changed for the editor and has to be put back on saving. */
  undo: Undo | null;
  /** The author wants changes marked. */
  tracked: boolean;
  /** What opened it; saving encrypts it again. */
  secret: Secret | null;
  /** The file was damaged, so something may be missing. */
  repaired: boolean;
}

/** By content: files often have the wrong extension, such as DOCX files named .doc. */
function formatOf(files: Files): "docx" | "odt" {
  if (files["content.xml"] && (files["META-INF/manifest.xml"] || files["styles.xml"])) return "odt";
  if (isEncryptedOdt(files)) return "odt";
  if (Object.keys(files).some((name) => /^\/?word\/[^/]+\.xml$/.test(name))) return "docx";
  throw new FormatError(Object.keys(files).length ? "unknown" : "damaged");
}

/** Throws `password` when the document asks for one, and `wrong-password` when it is another one. */
export function openDocument(bytes: Uint8Array, password?: string): Opened {
  try {
    if (isOle(bytes)) return openOle(bytes, password);
    const head = new TextDecoder("latin1").decode(bytes.subarray(0, 5));
    if (head.startsWith("{\\rt")) throw new FormatError("rtf");
    if (!head.startsWith("PK")) throw new FormatError("unknown");
    return openZip(bytes, password);
  } catch (error) {
    // Whatever goes wrong in a damaged file, the reader of the message can only do one thing about it.
    throw error instanceof FormatError ? error : new FormatError("damaged", String(error));
  }
}

function openOle(bytes: Uint8Array, password?: string): Opened {
  const streams = readOle(bytes);
  const secret = password === undefined ? undefined : { password };
  if (isEncryptedOffice(streams)) {
    if (!secret) throw new FormatError("password");
    return { ...openZip(decryptOffice(streams, secret)), secret };
  }
  const open = decryptDoc(streams, secret);
  return { ...fromModel("doc", readDoc(open)), secret: open === streams ? null : secret! };
}

function openZip(bytes: Uint8Array, password?: string): Opened {
  let { files, repaired } = unpack(bytes);
  if (formatOf(files) === "docx") {
    if (repaired) completeDocx(files);
    repaired = limitDepth(files) || repaired;
    return { format: "docx", losses: [], secret: null, repaired, ...prepareDocx(repaired ? pack(files) : bytes, files) };
  }
  if (!isEncryptedOdt(files)) return { ...fromModel("odt", readOdt(files)), repaired };
  if (password === undefined) throw new FormatError("password");
  const secret = { password };
  return { ...fromModel("odt", readOdt(decryptOdt(files, secret))), repaired, secret };
}

function fromModel(format: Format, model: DocModel): Opened {
  let docx = writeDocx(model);
  const files = unzip(docx);
  if (limitDepth(files)) docx = pack(files);
  return { format, docx, losses: [...model.losses], undo: null, tracked: model.tracking ?? false, secret: null, repaired: false };
}

/** For files the editor refuses: reads what it can and writes a new document from that. */
export function rebuildDocx(docx: Uint8Array): { docx: Uint8Array; losses: Loss[] } {
  const { docx: rebuilt, losses } = fromModel("docx", readDocx(docx));
  return { docx: rebuilt, losses: [...new Set<Loss>([...losses, "formatting"])] };
}

export function docxToOdt(docx: Uint8Array): { bytes: Uint8Array; losses: Loss[] } {
  const model = readDocx(docx);
  return { bytes: writeOdt(model), losses: [...model.losses] };
}
