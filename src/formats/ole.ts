// OLE compound files: the container of Word 97–2003 documents [MS-CFB].

import { Reader } from "./bytes";
import { FormatError } from "./model";

const END = 0xfffffffe;
const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

export const isOle = (bytes: Uint8Array) => SIGNATURE.every((byte, i) => bytes[i] === byte);

interface Entry { name: string; type: number; left: number; right: number; child: number; start: number; size: number }

/** Names in compound files are compared without regard to case. */
export class Streams extends Map<string, () => Uint8Array> {
  override get(name: string) { return super.get(name.toLowerCase()); }
  override has(name: string) { return super.has(name.toLowerCase()); }
  override set(name: string, read: () => Uint8Array) { return super.set(name.toLowerCase(), read); }
}

/** The streams directly below the root, by name. */
export function readOle(bytes: Uint8Array): Streams {
  if (!isOle(bytes)) throw new FormatError("damaged", "not a compound file");
  const file = new Reader(bytes);
  const sectorSize = 1 << file.u16(30);
  const miniSize = 1 << file.u16(32);
  if (sectorSize !== 512 && sectorSize !== 4096) throw new FormatError("damaged", "sector size");
  const perSector = sectorSize / 4;
  const offset = (sector: number) => (sector + 1) * sectorSize;
  // The last sector of a file is often cut short, so reads stop at the end.
  const sectorAt = (sector: number) => {
    const at = offset(sector);
    if (at >= bytes.length) throw new FormatError("damaged", `sector ${sector}`);
    return bytes.subarray(at, Math.min(at + sectorSize, bytes.length));
  };

  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) fatSectors.push(file.u32(76 + 4 * i));
  let next = file.u32(68);
  for (let guard = file.u32(72); guard > 0 && next < END; guard--) {
    for (let i = 0; i < perSector - 1; i++) fatSectors.push(file.u32(offset(next) + 4 * i));
    next = file.u32(offset(next) + sectorSize - 4);
  }
  const table = (sectors: number[]) => {
    const out = new Uint32Array(sectors.length * perSector).fill(0xffffffff);
    sectors.forEach((sector, index) => {
      const data = new Reader(sectorAt(sector));
      for (let i = 0; i + 4 <= data.length; i += 4) out[index * perSector + i / 4] = data.u32(i);
    });
    return out;
  };
  const chain = (fat: Uint32Array, start: number) => {
    const sectors: number[] = [];
    for (let at = start; at < END && at < fat.length; at = fat[at]!) {
      if (sectors.length > fat.length) throw new FormatError("damaged", "sector loop");
      sectors.push(at);
    }
    return sectors;
  };
  const join = (parts: Uint8Array[], size: number) => {
    const out = new Uint8Array(size);
    let at = 0;
    for (const part of parts) {
      if (at >= size) break;
      out.set(part.subarray(0, size - at), at);
      at += part.length;
    }
    return out;
  };

  const fat = table(fatSectors.filter((sector) => sector < END - 1));
  const read = (start: number, size?: number) => {
    const sectors = chain(fat, start);
    const total = sectors.length * sectorSize;
    return join(sectors.map(sectorAt), size === undefined ? total : Math.min(size, total));
  };

  const directory = new Reader(read(file.u32(48)));
  const entries: Entry[] = [];
  for (let at = 0; at + 128 <= directory.length; at += 128) {
    const chars = Math.max(0, Math.min(32, directory.u16(at + 64) / 2) - 1);
    entries.push({
      name: directory.utf16(at, chars), type: directory.u8(at + 66),
      left: directory.u32(at + 68), right: directory.u32(at + 72), child: directory.u32(at + 76),
      start: directory.u32(at + 116), size: directory.u32(at + 120),
    });
  }
  const root = entries[0];
  if (!root) throw new FormatError("damaged", "no directory");
  const miniFat = table(chain(fat, file.u32(60)));
  let miniStream: Uint8Array | undefined;
  const cutoff = file.u32(56);

  const streams = new Streams();
  const seen = new Set<number>();
  const walk = (index: number) => {
    const pending = [index];
    while (pending.length) {
      const id = pending.pop()!;
      const entry = entries[id];
      if (!entry || seen.has(id)) continue;
      seen.add(id);
      pending.push(entry.left, entry.right);
      if (entry.type !== 2) continue;
      streams.set(entry.name, () => {
        if (entry.size >= cutoff) return read(entry.start, entry.size);
        const mini = (miniStream ??= read(root.start, root.size));
        return join(chain(miniFat, entry.start).map((s) => mini.subarray(s * miniSize, (s + 1) * miniSize)), entry.size);
      });
    }
  };
  walk(root.child);
  return streams;
}
