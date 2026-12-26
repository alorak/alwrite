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
}, {
  // Comments and tracked changes carry the local time in Word, although a Z stands behind it.
  // The engine wrote universal time, which Word shows as it is, hours off.
  name: "local time of comments",
  marker: "alwriteLocalTime",
  edits: [
    ["()=>`${new Date().toISOString().slice(0,19)}Z`", "function alwriteLocalTime(){let e=new Date();return`${new Date(e-e.getTimezoneOffset()*6e4).toISOString().slice(0,19)}Z`}"],
  ],
}, {
  // The engine reads outlined, shadowed, embossed and engraved letters and the effects of
  // Word 2010, but draws only plain outlines. What they look like is worked out in
  // src/effects.ts, which hangs itself in here: once for reading and once for drawing.
  name: "reading text effects",
  marker: "alwriteEffects",
  edits: [
    ['for(let n of e.children){if(n.kind==="textValue")continue;if(n.localName==="ligatures")', 'for(let n of e.children){if(n.kind==="textValue")continue;let w=globalThis.alwriteEffects?.read(n);w&&t.push(w);if(n.localName==="ligatures")'],
    ['case "vanish":n.hidden=eo(m);break;}', 'case "vanish":n.hidden=eo(m);break;case "outline":case "shadow":case "emboss":case "imprint":(n.effects??={})[m.localName]=eo(m);break;default:m.localName.startsWith("alwrite:")&&((n.effects??={})[m.localName.slice(8)]=m.attributes.value)}'],
    ["&&e.textEffectExtent?.belowPt===t.textEffectExtent?.belowPt&&", "&&e.textEffectExtent?.belowPt===t.textEffectExtent?.belowPt&&(e.effects===t.effects||JSON.stringify(e.effects)===JSON.stringify(t.effects))&&"],
  ],
}, {
  name: "drawing text effects",
  marker: "alwriteEffects?.draw",
  edits: [
    ['e.horizontalScalePercent!==100&&(o.transformOrigin="left",o.transform=`scaleX(${e.horizontalScalePercent/100})`);}', 'e.horizontalScalePercent!==100&&(o.transformOrigin="left",o.transform=`scaleX(${e.horizontalScalePercent/100})`);e.effects&&globalThis.alwriteEffects?.draw(o,e,n);}'],
  ],
}, {
  // Lets the commands of the engine write the classic effects, and more parts of a section than
  // the size of its pages: `section` holds elements by their name, see src/sections.ts.
  name: "writing text effects and sections",
  marker: "alwriteSection",
  edits: [
    ['dstrike","highlight","vertAlign","position","caps","smallCaps","spacing","w","kern"]', 'dstrike","highlight","vertAlign","position","caps","smallCaps","spacing","w","kern","outline","shadow","emboss","imprint"]'],
    ["&&!cC(t)||!W7(t)", "&&!cC(t)&&t.section===void 0||!W7(t)"],
    ["if(!o&&!i&&t.breakType===void 0&&s.every", "if(!o&&!i&&t.breakType===void 0&&t.section===void 0&&s.every"],
    ['c=z7(c,t,o,u=>zE(u,"pgNumType"))', 'c=alwriteSection(z7(c,t,o,u=>zE(u,"pgNumType")),t.section,o)'],
    ["function jMe(e,t,n,r,o){", 'function alwriteSection(e,t,n){let r=(o,i,a=[])=>io(n(),o,Object.entries(i).map(([l,s])=>Qt(l,String(s))),a.map(([l,s])=>r(l,s)));for(let[o,i]of Object.entries(t??{})){e=e.filter(a=>a.localName!==o);i&&e.splice(zE(e,o),0,r(o,i.values,i.children))}return e}function jMe(e,t,n,r,o){'],
  ],
}, {
  // Clearing the formatting takes the effects of Word 2010 along, as in Word.
  name: "clearing text effects",
  marker: "alwriteClear",
  edits: [
    ['!n.authorable.has(l.localName)){if(l.kind!=="textValue"&&l.namespaceUri===b&&n.additive', '!n.authorable.has(l.localName)){if(alwriteClear(l,t,n))continue;if(l.kind!=="textValue"&&l.namespaceUri===b&&n.additive'],
    ["function O0e(e,t){", 'function alwriteClear(e,t,n){return !t.length&&n===wN&&e.namespaceUri==="http://schemas.microsoft.com/office/word/2010/wordml"}function O0e(e,t){'],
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
