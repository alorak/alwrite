// Rebuilds src-tauri/icons from icon.svg, taking the sizes where its details
// are unreadable from icon-small.svg. Run: node scripts/icons.mjs
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SMALL = 64; // pixels
// The icns entries of at most that many pixels.
const SMALL_ICNS = new Set(["is32", "s8mk", "il32", "l8mk", "icp4", "icp5", "ic04", "ic05", "ic11", "ic12"]);

const icons = fileURLToPath(new URL("../src-tauri/icons/", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "alwrite-icons-"));
const render = (name) => {
  const out = join(temp, name);
  execFileSync("npx", ["tauri", "icon", join(icons, `${name}.svg`), "-o", out], { stdio: ["ignore", "ignore", "inherit"] });
  return out;
};

function icoEntries(file) {
  const data = readFileSync(file);
  return Array.from({ length: data.readUInt16LE(4) }, (_, i) => {
    const header = Buffer.from(data.subarray(6 + 16 * i, 22 + 16 * i));
    const start = header.readUInt32LE(12);
    return { size: header[0] || 256, header, image: data.subarray(start, start + header.readUInt32LE(8)) };
  });
}

function mergeIco(large, small) {
  const smallEntries = icoEntries(small);
  const entries = icoEntries(large).map((e) => (e.size <= SMALL ? smallEntries.find((s) => s.size === e.size) : e));
  const head = Buffer.alloc(6);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(entries.length, 4);
  let offset = 6 + 16 * entries.length;
  for (const { header, image } of entries) {
    header.writeUInt32LE(offset, 12);
    offset += image.length;
  }
  return Buffer.concat([head, ...entries.map((e) => e.header), ...entries.map((e) => e.image)]);
}

function icnsChunks(file) {
  const data = readFileSync(file);
  const chunks = [];
  for (let at = 8; at < data.length; at += data.readUInt32BE(at + 4)) {
    chunks.push({ type: data.toString("latin1", at, at + 4), bytes: data.subarray(at, at + data.readUInt32BE(at + 4)) });
  }
  return chunks;
}

function mergeIcns(large, small) {
  const smallChunks = icnsChunks(small);
  const body = Buffer.concat(
    icnsChunks(large).map((c) => (SMALL_ICNS.has(c.type) ? smallChunks.find((s) => s.type === c.type) : c).bytes),
  );
  const head = Buffer.from("icns\0\0\0\0", "latin1");
  head.writeUInt32BE(8 + body.length, 4);
  return Buffer.concat([head, body]);
}

try {
  const large = render("icon");
  const small = render("icon-small");
  copyFileSync(join(small, "32x32.png"), join(icons, "32x32.png"));
  copyFileSync(join(large, "128x128.png"), join(icons, "128x128.png"));
  copyFileSync(join(large, "128x128@2x.png"), join(icons, "128x128@2x.png"));
  writeFileSync(join(icons, "icon.ico"), mergeIco(join(large, "icon.ico"), join(small, "icon.ico")));
  writeFileSync(join(icons, "icon.icns"), mergeIcns(join(large, "icon.icns"), join(small, "icon.icns")));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
