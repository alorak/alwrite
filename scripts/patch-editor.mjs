// Runs after `npm install` and corrects the editor engine where it differs from Word.
// Every change names the exact code it replaces, so a new engine version that no
// longer has it stops the installation instead of going unnoticed.

import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../node_modules/@docx-editor.dev/core/dist/", import.meta.url));

const PATCHES = [{
  // What replaces the hint of a content control takes the formatting the control states
  // (w:sdtPr/w:rPr), as in Word. The engine left it without any.
  name: "content control formatting",
  marker: "alwriteControlFormat",
  edits: [
    ["function sLe(e,t,n,r){", 'function alwriteControlFormat(e,t){let n=at(e).showingPlaceholder&&fn(e)?.children.find(r=>pn(r,"rPr"));return n&&n.children.length?ew(n,t):void 0}function sLe(e,t,n,r){'],
    ["lp(tt(d),p=>Ar(i,p?[p,...Zl(i,m)]:Zl(i,m)),i,l)", "lp(tt(d),p=>Ar(i,(p=p??alwriteControlFormat(o,i))?[p,...Zl(i,m)]:Zl(i,m)),i,l)"],
    ["lp(tt(t),u=>Ar(o,u?[u,...i]:i),o,l)", "lp(tt(t),u=>Ar(o,(u=u??alwriteControlFormat(t,o))?[u,...i]:i),o,l)"],
    ["function zd(e,t,n,r,o){\nreturn lp(e,i=>yy(n,t,i),n,r,o)}", "function zd(e,t,n,r,o,a){\nreturn lp(e,i=>yy(n,t,i??(a&&alwriteControlFormat(a,n))),n,r,o)}"],
    ['zd(a,"",i,d,r)', 'zd(a,"",i,d,r,o)'],
    ["zd(u,s.text,d,m)", "zd(u,s.text,d,m,void 0,o)"],
  ],
}, {
  // Word lets people type in a generated table of contents; the engine kept all of it locked.
  // `En` lists the locked places and is empty now. What draws the frame with the update button,
  // follows clicks or updates the table asks `alwriteContents`, which is the old function.
  name: "typing in the table of contents",
  marker: "alwriteContents",
  edits: [
    ["function En(e){let t=Fd(e),n=qK.get(t);if(n)return n;", "function En(e){return []}function alwriteContentsAt(e,t){return alwriteContents(e).find(n=>n.paragraphId===t.paragraphId&&FT(n,t.offset))?.toc}function alwriteContents(e){let t=Fd(e),n=qK.get(t);if(n)return n;"],
    ["for(let o of En(e)){let a=r.get(o.toc.id);", "for(let o of alwriteContents(e)){let a=r.get(o.toc.id);"],
    ["function s3(e,t){\nif(Bo(e,{anchor:t,head:t}))return Ho(e,t);if(!AT(e).has(t.paragraphId))return", "function s3(e,t){let n=alwriteContentsAt(e,t);if(n)return n;if(!alwriteContents(e).some(r=>r.paragraphId===t.paragraphId))return"],
    ['let o=n?.closest("[data-start]");return En(e).find(', 'let o=n?.closest("[data-start]");return alwriteContents(e).find('],
    ["function dY(e,t){let n=En(e).find(", "function dY(e,t){let n=alwriteContents(e).find("],
    ["!cA(e,o)&&Bo(e,Me(o))", "!cA(e,o)&&alwriteContentsAt(e,o)"],
    ["function gh(e,t){for(let n of [t.head,t.anchor])if(Bo(e,Me(n))){let r=Ho(e,n);if(r)return r}}", "function gh(e,t){for(let n of [t.head,t.anchor]){let r=alwriteContentsAt(e,n);if(r)return r}}"],
  ],
}];

const count = (text, part) => text.split(part).length - 1;
let changed = false;
for (const { name, marker, edits } of PATCHES) {
  const files = readdirSync(dist).filter((file) => file.endsWith(".js")).map((file) => [dist + file, readFileSync(dist + file, "utf8")]);
  if (files.some(([, code]) => code.includes(marker))) continue;
  const target = files.filter(([, code]) => edits.every(([from]) => count(code, from) === 1));
  if (target.length !== 1) {
    console.error(`The editor engine has changed: the correction "${name}" in scripts/patch-editor.mjs no longer fits.`);
    process.exit(1);
  }
  const [[file, code]] = target;
  writeFileSync(file, edits.reduce((text, [from, to]) => text.replace(from, () => to), code));
  changed = true;
}
// The development server keeps its own copy of the engine.
if (changed) rmSync(new URL("../node_modules/.vite", import.meta.url), { recursive: true, force: true });
