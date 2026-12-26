import { unzipSync, zipSync, type Zippable } from "fflate";
import { FormatError } from "./model";

/** Little endian reads that fail with a readable error instead of NaN. */
export class Reader {
  readonly view: DataView;
  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  get length() { return this.bytes.length; }
  private check(at: number, size: number) {
    if (!(at >= 0 && at + size <= this.bytes.length)) throw new FormatError("damaged", `read at ${at}`);
  }
  u8(at: number) { this.check(at, 1); return this.view.getUint8(at); }
  u16(at: number) { this.check(at, 2); return this.view.getUint16(at, true); }
  s16(at: number) { this.check(at, 2); return this.view.getInt16(at, true); }
  u32(at: number) { this.check(at, 4); return this.view.getUint32(at, true); }
  s32(at: number) { this.check(at, 4); return this.view.getInt32(at, true); }
  slice(at: number, size: number) { this.check(at, size); return this.bytes.subarray(at, at + size); }
  utf16(at: number, chars: number) {
    this.check(at, chars * 2);
    let text = "";
    for (let i = 0; i < chars; i++) text += String.fromCharCode(this.view.getUint16(at + 2 * i, true));
    return text;
  }
}

/** Far above real documents, far below what a zip bomb needs to hurt. */
export const MAX_UNPACKED = 1024 * 1024 * 1024;

export function unzip(bytes: Uint8Array): Record<string, Uint8Array> {
  let total = 0;
  try {
    return unzipSync(bytes, {
      filter: (file) => {
        total += file.originalSize;
        if (total > MAX_UNPACKED) throw new FormatError("too-large");
        return !file.name.endsWith("/");
      },
    });
  } catch (error) {
    if (error instanceof FormatError) throw error;
    throw new FormatError("damaged", String(error));
  }
}

const encoder = new TextEncoder();

export function zip(files: [name: string, content: string | Uint8Array, stored?: boolean][]): Uint8Array {
  const entries: Zippable = {};
  for (const [name, content, stored] of files) {
    const data = typeof content === "string" ? encoder.encode(content) : content;
    entries[name] = [data, { level: stored ? 0 : 6 }];
  }
  return zipSync(entries);
}

const starts = (bytes: Uint8Array, ...head: number[]) => head.every((byte, i) => bytes[i] === byte);

/** By content: the extension in the file name is often wrong. */
export function imageExtension(bytes: Uint8Array): string | null {
  if (starts(bytes, 0x89, 0x50, 0x4e, 0x47)) return "png";
  if (starts(bytes, 0xff, 0xd8)) return "jpeg";
  if (starts(bytes, 0x47, 0x49, 0x46)) return "gif";
  if (starts(bytes, 0x42, 0x4d)) return "bmp";
  if (starts(bytes, 0x49, 0x49, 0x2a) || starts(bytes, 0x4d, 0x4d, 0, 0x2a)) return "tiff";
  if (starts(bytes, 0xd7, 0xcd, 0xc6, 0x9a) || starts(bytes, 1, 0, 9, 0)) return "wmf";
  if (starts(bytes, 1, 0, 0, 0) && bytes[40] === 0x20 && bytes[41] === 0x45) return "emf";
  if (/^\s*(<\?xml[\s\S]*?)?<svg/.test(new TextDecoder().decode(bytes.subarray(0, 600)))) return "svg";
  return null;
}
