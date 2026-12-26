// Documents that take a password to open: DOCX [MS-OFFCRYPTO], DOC [MS-DOC 2.2.6]
// and ODT (OpenDocument part 3). What was opened with a password is saved with it.

import { cbc, ecb, gcm } from "@noble/ciphers/aes.js";
import { argon2id } from "@noble/hashes/argon2.js";
import { hmac } from "@noble/hashes/hmac.js";
import { md5, sha1 } from "@noble/hashes/legacy.js";
import { pbkdf2 } from "@noble/hashes/pbkdf2.js";
import { sha256, sha384, sha512 } from "@noble/hashes/sha2.js";
import { deflateSync, inflateSync } from "fflate";
import { Reader, unzip, zip } from "./bytes";
import { FormatError } from "./model";
import { Streams, writeOle, type OleNode } from "./ole";
import { descendants, elements, child, parseXml, tag, XML_HEAD, type XmlElement } from "./xml";

/** The password of an open document. `spun` spares the slow part of every save after the first. */
export interface Secret { password: string; spun?: { salt: Uint8Array; hash: Uint8Array } }

const random = (size: number) => crypto.getRandomValues(new Uint8Array(size));
const number = (value: number) => { const out = new Uint8Array(4); new DataView(out.buffer).setUint32(0, value, true); return out; };
const bytesOf = (hex: string) => Uint8Array.from(hex.match(/../g)!, (pair) => parseInt(pair, 16));
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i]);
const fromBase64 = (text = "") => Uint8Array.from(atob(text.replace(/\s/g, "")), (char) => char.charCodeAt(0));
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

function join(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

function utf16(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < text.length; i++) view.setUint16(2 * i, text.charCodeAt(i), true);
  return out;
}

const unsupported = (detail: string) => new FormatError("encryption", detail);

// ---- DOCX --------------------------------------------------------------------

const HASHES = { SHA1: sha1, SHA256: sha256, SHA384: sha384, SHA512: sha512 } as const;
type Hash = (typeof HASHES)[keyof typeof HASHES];
const SEGMENT = 4096;
const BLOCK_KEYS = {
  verifier: bytesOf("fea7d2763b4b9e79"), verifierHash: bytesOf("d7aa0f6d3061344e"), key: bytesOf("146e0be7abacd0d6"),
  hmacKey: bytesOf("5fb2ad010cb9e1f6"), hmacValue: bytesOf("a0677f02b22c8433"),
};

/** Makes guessing slow: the hash goes through itself many times. */
function spin(hash: Hash, salt: Uint8Array, password: string, rounds: number): Uint8Array {
  let value = hash(join(salt, utf16(password)));
  const input = new Uint8Array(4 + value.length);
  const view = new DataView(input.buffer);
  for (let i = 0; i < rounds; i++) {
    view.setUint32(0, i, true);
    input.set(value, 4);
    value = hash(input);
  }
  return value;
}

const fit = (bytes: Uint8Array, size: number) => { const out = new Uint8Array(size).fill(0x36); out.set(bytes.subarray(0, size)); return out; };
const decryptCbc = (key: Uint8Array, iv: Uint8Array, data: Uint8Array) => cbc(key, iv, { disablePadding: true }).decrypt(data);
const encryptCbc = (key: Uint8Array, iv: Uint8Array, data: Uint8Array) => {
  const padded = new Uint8Array(Math.ceil(data.length / 16) * 16);
  padded.set(data);
  return cbc(key, iv, { disablePadding: true }).encrypt(padded);
};

function segments(data: Uint8Array, hash: Hash, salt: Uint8Array, blockSize: number, run: (iv: Uint8Array, part: Uint8Array) => Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  for (let at = 0; at < data.length; at += SEGMENT) parts.push(run(fit(hash(join(salt, number(at / SEGMENT))), blockSize), data.subarray(at, at + SEGMENT)));
  return join(...parts);
}

export const isEncryptedOffice = (streams: Streams) => streams.has("EncryptedPackage");

export function decryptOffice(streams: Streams, secret: Secret): Uint8Array {
  const info = new Reader(streams.get("EncryptionInfo")?.() ?? new Uint8Array());
  const data = new Reader(streams.get("EncryptedPackage")!());
  const size = data.u32(0);
  // The last block may be cut short in a damaged file; what is whole can still be read.
  const content = data.slice(8, (data.length - 8) & ~15);
  const major = info.u16(0);
  const minor = info.u16(2);
  const open = major === 4 && minor === 4 ? agile(info, secret) : minor === 2 && major >= 2 && major <= 4 ? standard(info, secret) : null;
  if (!open) throw unsupported(`version ${major}.${minor}`);
  return open(content).subarray(0, size);
}

function agile(info: Reader, secret: Secret) {
  const xml = parseXml(info.slice(8, info.length - 8));
  const locate = (name: string) => descendants(xml, name).concat(descendants(xml, `p:${name}`))[0]?.attrs;
  const data = locate("keyData");
  const lock = locate("encryptedKey");
  if (!data || !lock) throw unsupported("no password");
  const hashOf = (name = "") => HASHES[name.replace("-", "") as keyof typeof HASHES] ?? (() => { throw unsupported(name); })();
  for (const part of [data, lock]) {
    if (part.cipherAlgorithm !== "AES" || part.cipherChaining !== "ChainingModeCBC") throw unsupported(`${part.cipherAlgorithm} ${part.cipherChaining}`);
  }
  const rounds = Number(lock.spinCount);
  if (!(rounds >= 0 && rounds <= 10_000_000)) throw unsupported("spin count");
  const hash = hashOf(lock.hashAlgorithm);
  const salt = fromBase64(lock.saltValue);
  const spun = spin(hash, salt, secret.password, rounds);
  const unlock = (blockKey: Uint8Array, value?: string) =>
    decryptCbc(fit(hash(join(spun, blockKey)), Number(lock.keyBits) / 8), fit(salt, Number(lock.blockSize)), fromBase64(value));
  const verifier = unlock(BLOCK_KEYS.verifier, lock.encryptedVerifierHashInput).subarray(0, Number(lock.saltSize));
  const size = Number(lock.hashSize);
  if (!same(hash(verifier).subarray(0, size), unlock(BLOCK_KEYS.verifierHash, lock.encryptedVerifierHashValue).subarray(0, size))) throw new FormatError("wrong-password");
  const key = unlock(BLOCK_KEYS.key, lock.encryptedKeyValue).subarray(0, Number(data.keyBits) / 8);
  return (content: Uint8Array) => segments(content, hashOf(data.hashAlgorithm), fromBase64(data.saltValue), Number(data.blockSize), (iv, part) => decryptCbc(key, iv, part));
}

/** SHA-1 as Windows turns it into a key [MS-OFFCRYPTO 2.3.4.7]. */
function cryptoApiKey(hash: Uint8Array, size: number) {
  const mask = (value: number) => sha1(new Uint8Array(64).fill(value).map((byte, i) => byte ^ (hash[i] ?? 0)));
  return join(mask(0x36), mask(0x5c)).subarray(0, size);
}

function standard(info: Reader, secret: Secret) {
  const header = 12;
  const verifier = header + info.u32(8);
  if (![0, 0x660e, 0x660f, 0x6610].includes(info.u32(header + 8))) throw unsupported("cipher");
  const salt = info.slice(verifier + 4, 16);
  const spun = spin(sha1, salt, secret.password, 50_000);
  const key = cryptoApiKey(sha1(join(spun, number(0))), (info.u32(header + 16) || 128) / 8);
  const open = (data: Uint8Array) => ecb(key, { disablePadding: true }).decrypt(data);
  if (!same(sha1(open(info.slice(verifier + 20, 16))), open(info.slice(verifier + 40, 32)).subarray(0, 20))) throw new FormatError("wrong-password");
  return open;
}

/** A string with its length in front, filled up to whole numbers. */
const counted = (text: string) => { const data = utf16(text); return join(number(data.length), data, new Uint8Array(-data.length & 3)); };
const VERSION_ONE = join(number(1), number(1), number(1));

/** What Word keeps next to an encrypted document, always the same. */
const DATA_SPACES: OleNode = ["\x06DataSpaces", [
  ["Version", join(counted("Microsoft.Container.DataSpaces"), VERSION_ONE)],
  ["DataSpaceMap", join(number(8), number(1), number(0x68), number(1), number(0), counted("EncryptedPackage"), counted("StrongEncryptionDataSpace"))],
  ["DataSpaceInfo", [["StrongEncryptionDataSpace", join(number(8), number(1), counted("StrongEncryptionTransform"))]]],
  ["TransformInfo", [["StrongEncryptionTransform", [["\x06Primary", join(number(0x58), number(1), counted("{FF9A3F03-56EF-4613-BDD5-5A41C1D07246}"),
    counted("Microsoft.Container.EncryptionTransform"), VERSION_ONE, number(0), number(0), number(0), number(4))]]]]],
]];

const SPINS = 100_000;

/** Encrypts the way current versions of Word do: AES-256 and SHA-512. */
export function encryptOffice(docx: Uint8Array, secret: Secret): Uint8Array {
  if (!secret.spun) { const salt = random(16); secret.spun = { salt, hash: spin(sha512, salt, secret.password, SPINS) }; }
  const { salt, hash } = secret.spun;
  const lock = (blockKey: Uint8Array, value: Uint8Array) => toBase64(encryptCbc(sha512(join(hash, blockKey)).subarray(0, 32), salt, value));
  const key = random(32);
  const dataSalt = random(16);
  const size = new Uint8Array(8);
  new DataView(size.buffer).setUint32(0, docx.length, true);
  const content = join(size, segments(docx, sha512, dataSalt, 16, (iv, part) => encryptCbc(key, iv, part)));
  const seal = (blockKey: Uint8Array, value: Uint8Array) => toBase64(encryptCbc(key, sha512(join(dataSalt, blockKey)).subarray(0, 16), value));
  const hmacKey = random(64);
  const verifier = random(16);
  const settings = { saltSize: 16, blockSize: 16, keyBits: 256, hashSize: 64, cipherAlgorithm: "AES", cipherChaining: "ChainingModeCBC", hashAlgorithm: "SHA512" };
  const uri = "http://schemas.microsoft.com/office/2006";
  const info = XML_HEAD.replace("\n", "\r\n") + tag("encryption", { xmlns: `${uri}/encryption`, "xmlns:p": `${uri}/keyEncryptor/password`, "xmlns:c": `${uri}/keyEncryptor/certificate` },
    tag("keyData", { ...settings, saltValue: toBase64(dataSalt) }),
    tag("dataIntegrity", { encryptedHmacKey: seal(BLOCK_KEYS.hmacKey, hmacKey), encryptedHmacValue: seal(BLOCK_KEYS.hmacValue, hmac(sha512, hmacKey, content)) }),
    tag("keyEncryptors", null, tag("keyEncryptor", { uri: `${uri}/keyEncryptor/password` }, tag("p:encryptedKey", {
      spinCount: SPINS, ...settings, saltValue: toBase64(salt), encryptedVerifierHashInput: lock(BLOCK_KEYS.verifier, verifier),
      encryptedVerifierHashValue: lock(BLOCK_KEYS.verifierHash, sha512(verifier)), encryptedKeyValue: lock(BLOCK_KEYS.key, key),
    }))));
  return writeOle([["EncryptionInfo", join(Uint8Array.of(4, 0, 4, 0), number(0x40), new TextEncoder().encode(info))], ["EncryptedPackage", content], DATA_SPACES]);
}

// ---- DOC ---------------------------------------------------------------------

function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const state = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + state[i]! + key[i % key.length]!) & 255;
    [state[i], state[j]] = [state[j]!, state[i]!];
  }
  const out = new Uint8Array(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 255;
    j = (j + state[i]!) & 255;
    [state[i], state[j]] = [state[j]!, state[i]!];
    out[n] = data[n]! ^ state[(state[i]! + state[j]!) & 255]!;
  }
  return out;
}

/** The part of the main stream that says how to read the rest is never encrypted. */
const PLAIN_START = 68;

/** The same document without its encryption; `streams` as they were when it has none. */
export function decryptDoc(streams: Streams, secret: Secret | undefined): Streams {
  const main = streams.get("WordDocument")?.();
  if (!main || main.length < PLAIN_START || new Reader(main).u16(0) !== 0xa5ec) return streams;
  const head = new Reader(main);
  const flags = head.u16(10);
  if (!(flags & 0x0100)) return streams;
  if (!secret) throw new FormatError("password");
  const tableName = flags & 0x0200 ? "1Table" : "0Table";
  const table = streams.get(tableName)?.();
  if (flags & 0x8000 || !table) throw unsupported("obfuscation");
  const headerSize = head.u32(14);
  const keyOf = docKey(new Reader(table), secret);
  const decrypt = (data: Uint8Array, plain = 0) => {
    const parts: Uint8Array[] = [];
    for (let at = 0; at < data.length; at += 512) parts.push(rc4(keyOf(at / 512), data.subarray(at, at + 512)));
    const out = join(...parts);
    out.set(data.subarray(0, plain));
    return out;
  };
  const open = decrypt(main, PLAIN_START);
  new DataView(open.buffer).setUint16(10, flags & ~0x0100, true);
  const result = new Streams(streams);
  result.set("WordDocument", () => open);
  const openTable = decrypt(table, Math.min(headerSize, table.length));
  result.set(tableName, () => openTable);
  const data = streams.get("Data");
  if (data) { const openData = decrypt(data()); result.set("Data", () => openData); }
  return result;
}

function docKey(info: Reader, secret: Secret): (block: number) => Uint8Array {
  const major = info.u16(0);
  const minor = info.u16(2);
  let keyOf: (block: number) => Uint8Array;
  let verifier: number;
  let hash: typeof md5 | typeof sha1;
  if (major === 1 && minor === 1) {
    const salt = info.slice(4, 16);
    const start = md5(utf16(secret.password)).subarray(0, 5);
    const base = md5(join(...Array.from({ length: 16 }, () => [start, salt]).flat())).subarray(0, 5);
    keyOf = (block) => md5(join(base, number(block)));
    [verifier, hash] = [20, md5];
  } else if (minor === 2 && major >= 2 && major <= 4) {
    const header = 12;
    const at = header + info.u32(8);
    const size = (info.u32(header + 16) || 40) / 8;
    const base = sha1(join(info.slice(at + 4, 16), utf16(secret.password)));
    // Keys of 40 bits are filled up with zeros.
    keyOf = (block) => { const key = sha1(join(base, number(block))).subarray(0, size); return size === 5 ? join(key, new Uint8Array(11)) : key; };
    [verifier, hash] = [at + 20, sha1];
  } else throw unsupported(`version ${major}.${minor}`);
  const length = hash === md5 ? 16 : 20;
  // The size of the hash stands between the two in the newer kind.
  const check = rc4(keyOf(0), join(info.slice(verifier, 16), info.slice(verifier + (hash === md5 ? 16 : 20), length)));
  if (!same(hash(check.subarray(0, 16)), check.subarray(16))) throw new FormatError("wrong-password");
  return keyOf;
}

// ---- ODT ---------------------------------------------------------------------

type Files = Record<string, Uint8Array>;
const MANIFEST = "META-INF/manifest.xml";
const encryptionOf = (entry: XmlElement) => child(entry, "manifest:encryption-data");
const entriesOf = (files: Files) => files[MANIFEST] ? descendants(parseXml(files[MANIFEST]), "manifest:file-entry") : [];

export const isEncryptedOdt = (files: Files) => entriesOf(files).some(encryptionOf);

export function decryptOdt(files: Files, secret: Secret): Files {
  const keys = new Map<string, Uint8Array>();
  const out: Files = { ...files };
  for (const entry of entriesOf(files)) {
    const how = encryptionOf(entry);
    const path = entry.attrs["manifest:full-path"] ?? "";
    const data = files[path];
    if (!how || !data) continue;
    const plain = decryptEntry(how, data, secret, keys);
    // Newer versions of LibreOffice put a whole document inside.
    if (path === "encrypted-package") return unzip(plain);
    out[path] = plain;
  }
  return out;
}

function decryptEntry(how: XmlElement, data: Uint8Array, secret: Secret, keys: Map<string, Uint8Array>): Uint8Array {
  const algorithm = child(how, "manifest:algorithm")?.attrs ?? {};
  const derivation = child(how, "manifest:key-derivation")?.attrs ?? {};
  const start = child(how, "manifest:start-key-generation")?.attrs ?? {};
  const cipher = algorithm["manifest:algorithm-name"] ?? "";
  const kind = /#aes(?:128|192|256)-(cbc|gcm)$/.exec(cipher)?.[1];
  if (!kind) throw unsupported(cipher);
  const id = JSON.stringify([derivation, start]);
  let key = keys.get(id);
  if (!key) keys.set(id, key = odtKey(derivation, start, secret));
  const iv = fromBase64(algorithm["manifest:initialisation-vector"]);
  let packed: Uint8Array;
  try {
    if (kind === "gcm") packed = gcm(key, iv).decrypt(same(data.subarray(0, iv.length), iv) ? data.subarray(iv.length) : data);
    else {
      const padded = decryptCbc(key, iv, data);
      packed = padded.subarray(0, padded.length - (padded.at(-1) ?? 0));
    }
    const checksum = fromBase64(how.attrs["manifest:checksum"]);
    const type = how.attrs["manifest:checksum-type"] ?? "";
    if (kind === "cbc" && checksum.length && /1k$/i.test(type) && !same((/sha256/i.test(type) ? sha256 : sha1)(packed.subarray(0, 1024)), checksum)) throw new Error("checksum");
  } catch { throw new FormatError("wrong-password"); }
  try { return inflateSync(packed); } catch { return packed; }
}

function odtKey(derivation: Record<string, string>, start: Record<string, string>, secret: Secret): Uint8Array {
  const password = new TextEncoder().encode(secret.password);
  const first = (/sha256/i.test(start["manifest:start-key-generation-name"] ?? "") ? sha256 : sha1)(password);
  const salt = fromBase64(derivation["manifest:salt"]);
  const name = derivation["manifest:key-derivation-name"] ?? "";
  const dkLen = Number(derivation["manifest:key-size"] ?? 16);
  const amount = (key: string, most: number) => { const value = Number(derivation[key]); if (!(value > 0 && value <= most)) throw unsupported(key); return value; };
  if (/argon2id$/i.test(name)) {
    return argon2id(first, salt, { t: amount("loext:argon2-iterations", 50), m: amount("loext:argon2-memory", 1 << 20), p: amount("loext:argon2-lanes", 64), dkLen });
  }
  if (!/pbkdf2$/i.test(name)) throw unsupported(name);
  return pbkdf2(sha1, first, salt, { c: amount("manifest:iteration-count", 10_000_000), dkLen });
}

/** AES-256 as OpenDocument 1.2 describes it, which every current program reads. */
export function encryptOdt(odt: Uint8Array, secret: Secret): Uint8Array {
  const files = unzip(odt);
  const salt = random(16);
  const rounds = 100_000;
  const key = pbkdf2(sha1, sha256(new TextEncoder().encode(secret.password)), salt, { c: rounds, dkLen: 32 });
  const manifest = parseXml(files[MANIFEST]!);
  const out: [string, string | Uint8Array, boolean?][] = [["mimetype", files.mimetype!, true]];
  const entries = elements(manifest, "manifest:file-entry").map(({ attrs }) => {
    const path = attrs["manifest:full-path"]!;
    const data = files[path];
    if (!data || path === "mimetype") return tag("manifest:file-entry", attrs);
    const packed = deflateSync(data);
    const iv = random(16);
    out.push([path, cbc(key, iv).encrypt(packed), true]);
    return tag("manifest:file-entry", { ...attrs, "manifest:size": data.length },
      tag("manifest:encryption-data", { "manifest:checksum-type": "urn:oasis:names:tc:opendocument:xmlns:manifest:1.0#sha256-1k", "manifest:checksum": toBase64(sha256(packed.subarray(0, 1024))) },
        tag("manifest:algorithm", { "manifest:algorithm-name": "http://www.w3.org/2001/04/xmlenc#aes256-cbc", "manifest:initialisation-vector": toBase64(iv) }),
        tag("manifest:start-key-generation", { "manifest:start-key-generation-name": "http://www.w3.org/2000/09/xmldsig#sha256", "manifest:key-size": 32 }),
        tag("manifest:key-derivation", { "manifest:key-derivation-name": "PBKDF2", "manifest:key-size": 32, "manifest:iteration-count": rounds, "manifest:salt": toBase64(salt) })));
  });
  out.push([MANIFEST, XML_HEAD + tag("manifest:manifest", manifest.attrs, ...entries)]);
  return zip(out);
}
