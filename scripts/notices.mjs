// Collects the licences of everything inside the app into dist/licenses.txt,
// which Help > About shows. Runs after the page is built: node scripts/notices.mjs
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
/** Text -> the packages it belongs to; most of them share a few texts. */
const texts = new Map();
const names = [];

function add(name, license, folder) {
  names.push(`${name} (${license ?? "see below"})`);
  const files = existsSync(folder) ? readdirSync(folder).map((file) => join(folder, file)) : [];
  if (existsSync(join(folder, "licenses"))) files.push(...readdirSync(join(folder, "licenses")).map((file) => join(folder, "licenses", file)));
  for (const file of files) {
    if (!/(licen[cs]e|copying|notice|OFL|LPPL|ECMA)/i.test(file.slice(folder.length)) || !statSync(file).isFile()) continue;
    const text = readFileSync(file, "utf8").replace(/\r/g, "").trim();
    texts.set(text, [...(texts.get(text) ?? []), name]);
  }
}

const { packages } = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
for (const [path, entry] of Object.entries(packages)) {
  if (path && !entry.dev && !entry.optional) add(`${path.replace(/^.*node_modules\//, "")} ${entry.version}`, entry.license, join(root, path));
}

const android = process.env.TAURI_ENV_PLATFORM === "android";
if (android) names.push("AndroidX, Material Components, Kotlin and Jackson (Apache-2.0)"); // Gradle adds them.
const target = android ? "aarch64-linux-android" : execFileSync("rustc", ["-vV"], { encoding: "utf8" }).match(/host: (.*)/)[1];
const metadata = JSON.parse(execFileSync("cargo", ["metadata", "--format-version", "1", "--locked", "--filter-platform", target, "--manifest-path", join(root, "src-tauri/Cargo.toml")], { encoding: "utf8", maxBuffer: 1 << 28 }));
const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]));
const used = new Set();
(function visit(id) {
  if (used.has(id)) return;
  used.add(id);
  // Neither tests nor build scripts end up in the app.
  for (const { pkg, dep_kinds } of nodes.get(id).deps) if (dep_kinds.some(({ kind }) => kind === null)) visit(pkg);
})(metadata.resolve.root);
for (const crate of metadata.packages) {
  if (used.has(crate.id) && crate.id !== metadata.resolve.root) add(`${crate.name} ${crate.version}`, crate.license, dirname(crate.manifest_path));
}

const rule = "\n\n" + "-".repeat(78) + "\n\n";
const all = ["alwrite is made with the work of others. Thank you.", readFileSync(join(root, "LICENSE"), "utf8").trim(), names.sort().join("\n"),
  ...[...texts].map(([text, owners]) => `${owners.join(", ")}\n\n${text}`)];
writeFileSync(join(root, "dist/licenses.txt"), all.join(rule) + "\n");
console.log(`${names.length} packages, ${texts.size} licence texts`);
