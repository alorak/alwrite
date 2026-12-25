// Pictures and drawing properties inside Word 97–2003 files [MS-ODRAW].

import { unzlibSync } from "fflate";
import { Reader } from "./bytes";
import type { ImageData } from "./model";

export interface EscherRecord { type: number; instance: number; container: boolean; at: number; size: number }

export function* records(data: Reader, from: number, to: number): Generator<EscherRecord> {
  let at = from;
  while (at + 8 <= Math.min(to, data.length)) {
    const head = data.u16(at);
    const size = Math.min(data.u32(at + 4), data.length - at - 8);
    yield { type: data.u16(at + 2), instance: head >> 4, container: (head & 15) === 15, at: at + 8, size };
    at += 8 + size;
  }
}

/** Every record of a type, also inside containers. */
export function find(data: Reader, from: number, to: number, type: number, depth = 0): EscherRecord[] {
  const found: EscherRecord[] = [];
  for (const record of records(data, from, to)) {
    if (record.type === type) found.push(record);
    else if (record.container && depth < 20) found.push(...find(data, record.at, record.at + record.size, type, depth + 1));
  }
  return found;
}

const TWO_IDS = new Set([0x46b, 0x6e3, 0x6e1, 0x7a9, 0x6e5, 0x3d5, 0x217, 0x543]);

/** The picture in a blip record. PICT, an old Mac format, has no reader anywhere today. */
export function readBlip(data: Reader, record: EscherRecord): ImageData | null {
  const ids = TWO_IDS.has(record.instance) ? 32 : 16;
  const body = data.slice(record.at, record.size);
  if (record.type === 0xf01a || record.type === 0xf01b) {
    const head = new Reader(body.subarray(ids, ids + 34));
    const packed = body.subarray(ids + 34);
    const bytes = head.u8(32) === 0 ? unzlibSync(packed) : packed;
    if (record.type === 0xf01a) return { bytes, extension: "emf" };
    return { bytes: placeable(bytes, head), extension: "wmf" };
  }
  const pixels = body.subarray(ids + 1);
  switch (record.type) {
    case 0xf01d: case 0xf02a: return { bytes: pixels, extension: "jpeg" };
    case 0xf01e: return { bytes: pixels, extension: "png" };
    case 0xf01f: return { bytes: bitmapFile(pixels), extension: "bmp" };
    case 0xf029: return { bytes: pixels, extension: "tiff" };
    default: return null;
  }
}

/** Word drops the header that gives a WMF its size; programs need it back. */
function placeable(bytes: Uint8Array, head: Reader): Uint8Array {
  if (bytes[0] === 0xd7 && bytes[1] === 0xcd) return bytes;
  const out = new Uint8Array(22 + bytes.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x9ac6cdd7, true);
  const box = [head.s32(4), head.s32(8), head.s32(12), head.s32(16)];
  const widthPoints = head.s32(20) / 12700;
  box.forEach((value, i) => view.setInt16(6 + 2 * i, Math.max(-32768, Math.min(32767, value)), true));
  const units = widthPoints > 0 ? Math.round((Math.abs(box[2]! - box[0]!) / widthPoints) * 72) : 1440;
  view.setUint16(14, Math.max(1, Math.min(65535, units)), true);
  let sum = 0;
  for (let i = 0; i < 20; i += 2) sum ^= view.getUint16(i, true);
  view.setUint16(20, sum, true);
  out.set(bytes, 22);
  return out;
}

/** A device independent bitmap without the file header in front of it. */
function bitmapFile(dib: Uint8Array): Uint8Array {
  if (dib[0] === 0x42 && dib[1] === 0x4d) return dib;
  const info = new Reader(dib);
  const headSize = info.u32(0);
  const bits = info.u16(headSize === 12 ? 10 : 14);
  const used = headSize === 12 ? 0 : info.u32(32);
  const masks = headSize === 40 && info.u32(16) === 3 ? 12 : 0;
  const palette = (used || (bits <= 8 ? 1 << bits : 0)) * (headSize === 12 ? 3 : 4);
  const out = new Uint8Array(14 + dib.length);
  const view = new DataView(out.buffer);
  out.set([0x42, 0x4d]);
  view.setUint32(2, out.length, true);
  view.setUint32(10, 14 + headSize + masks + palette, true);
  out.set(dib, 14);
  return out;
}

export function firstImage(data: Reader, from: number, to: number): ImageData | null {
  for (const record of records(data, from, to)) {
    if (record.type === 0xf007) {
      // A store entry: 36 bytes, a name, then the picture itself.
      const nested = firstImage(data, record.at + 36 + data.u8(record.at + 33), record.at + record.size);
      if (nested) return nested;
    } else if (record.type >= 0xf018 && record.type <= 0xf117) {
      return readBlip(data, record);
    } else if (record.container) {
      const nested = firstImage(data, record.at, record.at + record.size);
      if (nested) return nested;
    }
  }
  return null;
}

/** Shape properties that are plain numbers. */
export function shapeProperties(data: Reader, record: EscherRecord): Map<number, number> {
  const properties = new Map<number, number>();
  for (let i = 0; i < record.instance && record.at + 6 * i + 6 <= data.length; i++) {
    properties.set(data.u16(record.at + 6 * i) & 0x3fff, data.u32(record.at + 6 * i + 2));
  }
  return properties;
}
