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

// ---- Writing -----------------------------------------------------------------

/** A stream with its bytes, or a storage with what is in it. */
export type OleNode = [name: string, content: Uint8Array | OleNode[]];

const SECTOR = 512;
const MINI = 64;
const CUTOFF = 4096;
const NONE = 0xffffffff;

export function writeOle(root: OleNode[]): Uint8Array {
  interface Item { name: string; type: number; red: boolean; left: number; right: number; child: number; start: number; size: number; data?: Uint8Array }
  const items: Item[] = [{ name: "Root Entry", type: 5, red: false, left: NONE, right: NONE, child: NONE, start: END, size: 0 }];
  // Siblings form a search tree: shorter names first, then by capital letters.
  const add = (nodes: OleNode[]): number => {
    const sorted = [...nodes].sort(([a], [b]) => a.length - b.length || (a.toUpperCase() < b.toUpperCase() ? -1 : 1));
    // Only the last, incomplete row is red; that keeps the rules of a red-black tree.
    const rows = Math.floor(Math.log2(sorted.length + 1));
    const place = (from: number, to: number, row: number): number => {
      if (from >= to) return NONE;
      const middle = (from + to) >> 1;
      const [name, content] = sorted[middle]!;
      const id = items.length;
      const item: Item = { name, type: Array.isArray(content) ? 1 : 2, red: row >= rows, left: NONE, right: NONE, child: NONE, start: 0, size: 0 };
      items.push(item);
      if (Array.isArray(content)) item.child = add(content);
      else Object.assign(item, { data: content, size: content.length, start: END });
      item.left = place(from, middle, row + 1);
      item.right = place(middle + 1, to, row + 1);
      return id;
    };
    return place(0, sorted.length, 0);
  };
  items[0]!.child = add(root);

  const fat: number[] = [];
  const body: Uint8Array[] = [];
  const allot = (data: Uint8Array) => {
    if (!data.length) return END;
    const start = fat.length;
    const count = Math.ceil(data.length / SECTOR);
    for (let i = 1; i <= count; i++) fat.push(i === count ? END : start + i);
    const padded = new Uint8Array(count * SECTOR);
    padded.set(data);
    body.push(padded);
    return start;
  };
  const small = items.filter((item) => item.data?.length && item.size < CUTOFF);
  const miniFat: number[] = [];
  for (const item of small) {
    item.start = miniFat.length;
    const count = Math.ceil(item.size / MINI);
    for (let i = 1; i <= count; i++) miniFat.push(i === count ? END : item.start + i);
  }
  const miniStream = new Uint8Array(miniFat.length * MINI);
  for (const item of small) miniStream.set(item.data!, item.start * MINI);
  for (const item of items) if (item.size >= CUTOFF) item.start = allot(item.data!);
  Object.assign(items[0]!, { start: allot(miniStream), size: miniStream.length });

  const numbers = (values: number[], fill: number) => {
    const out = new Uint8Array(Math.ceil((values.length * 4) / SECTOR) * SECTOR).fill(fill);
    const view = new DataView(out.buffer);
    values.forEach((value, i) => view.setUint32(i * 4, value, true));
    return out;
  };
  const miniFatStart = allot(numbers(miniFat, 0xff));
  const directory = new Uint8Array(Math.ceil(items.length / 4) * SECTOR);
  const entry = new DataView(directory.buffer);
  for (let at = 0; at < directory.length; at += 128) for (const field of [68, 72, 76]) entry.setUint32(at + field, NONE, true);
  items.forEach((item, index) => {
    const at = index * 128;
    [...item.name].forEach((char, i) => entry.setUint16(at + 2 * i, char.charCodeAt(0), true));
    entry.setUint16(at + 64, (item.name.length + 1) * 2, true);
    entry.setUint8(at + 66, item.type);
    entry.setUint8(at + 67, item.red ? 0 : 1);
    [item.left, item.right, item.child].forEach((id, i) => entry.setUint32(at + 68 + 4 * i, id, true));
    entry.setUint32(at + 116, item.type === 1 ? 0 : item.start, true);
    entry.setUint32(at + 120, item.size, true);
  });
  const directoryStart = allot(directory);

  // The table also covers its own sectors, and those that list it when it is long.
  const used = fat.length;
  let fatCount = 0;
  let listCount = 0;
  for (;;) {
    const needed = Math.ceil((used + fatCount + listCount) / 128);
    const lists = needed > 109 ? Math.ceil((needed - 109) / 127) : 0;
    if (needed === fatCount && lists === listCount) break;
    fatCount = needed;
    listCount = lists;
  }
  for (let i = 0; i < fatCount; i++) fat.push(0xfffffffd);
  for (let i = 0; i < listCount; i++) fat.push(0xfffffffc);
  body.push(numbers(fat, 0xff));
  const listed = Array.from({ length: fatCount }, (_, i) => used + i);
  const lists: number[] = [];
  for (let i = 0; i < listCount; i++) {
    const part = listed.slice(109 + 127 * i, 109 + 127 * (i + 1));
    while (part.length < 127) part.push(NONE);
    lists.push(...part, i + 1 === listCount ? END : used + fatCount + i + 1);
  }
  body.push(numbers(lists, 0xff));

  const header = new Uint8Array(SECTOR);
  header.set(SIGNATURE);
  const head = new DataView(header.buffer);
  for (const [at, value] of [[24, 0x3e], [26, 3], [28, 0xfffe], [30, 9], [32, 6]] as const) head.setUint16(at, value, true);
  for (const [at, value] of [[44, fatCount], [48, directoryStart], [56, CUTOFF], [60, miniFatStart], [64, Math.ceil(miniFat.length / 128)],
    [68, listCount ? used + fatCount : END], [72, listCount]] as const) head.setUint32(at, value, true);
  for (let i = 0; i < 109; i++) head.setUint32(76 + 4 * i, listed[i] ?? NONE, true);

  const out = new Uint8Array(SECTOR + body.reduce((sum, part) => sum + part.length, 0));
  out.set(header);
  let at = SECTOR;
  for (const part of body) { out.set(part, at); at += part.length; }
  return out;
}
