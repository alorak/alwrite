// Effects of letters: the classic outline, shadow, embossed and engraved, and
// those of Word 2010 (w14, [MS-DOCX] 2.6.1). The editor reads the first and
// leaves both undrawn; scripts/patch-editor.mjs makes it ask here.

import type { DocxEditorInstance } from "@docx-editor.dev/core/editor";
import { attribute, child, children, type Element } from "./charts/read";

const W14 = "http://schemas.microsoft.com/office/word/2010/wordml";
const EMU = 12700; // per point
const NAMES: Record<string, string> = { tx1: "dk1", bg1: "lt1", tx2: "dk2", bg2: "lt2" };
/** The colours of the Office theme, for documents without one. */
const OFFICE: Record<string, string> = { dk1: "000000", lt1: "FFFFFF", dk2: "44546A", lt2: "E7E6E6", accent1: "4472C4", accent2: "ED7D31", accent3: "A5A5A5", accent4: "FFC000", accent5: "5B9BD5", accent6: "70AD47", hlink: "0563C1", folHlink: "954F72" };

/** The effects of a run, as the editor hands them back. Those with text come from `read`. */
export interface Effects { outline?: boolean; shadow?: boolean; emboss?: boolean; imprint?: boolean; stroke?: string; cast?: string; glow?: string; mirror?: string; fill?: string }
interface Run { effects?: Effects; color?: string | null; fontSizePt: number; highlight?: string | null; shading?: string | null }

const number = (element: Element | null, name: string, otherwise = 0) => { const value = Number(attribute(element, name) ?? NaN); return Number.isFinite(value) ? value : otherwise; };
const round = (value: number) => Math.round(value * 1000) / 1000;

/** A colour of the theme becomes a variable, since only the document knows its theme. */
function color(holder: Element | null): string | null {
  const element = child(holder, "srgbClr") ?? child(holder, "schemeClr");
  const value = attribute(element, "val");
  if (!element || !value) return null;
  let result: string;
  if (element.localName === "srgbClr") {
    if (!/^[0-9a-f]{6}$/i.test(value)) return null;
    result = `#${value}`;
  } else {
    const name = NAMES[value] ?? value;
    if (!OFFICE[name]) return null;
    result = `var(--theme-${name}, #${OFFICE[name]})`;
  }
  const mix = (share: number, other: string) => { if (share < 1) result = `color-mix(in srgb, ${result} ${round(Math.max(0, share) * 100)}%, ${other})`; };
  const part = (name: string, otherwise: number) => number(child(element, name), "val", otherwise) / 100000;
  const keep = part("lumMod", 100000);
  const light = part("lumOff", 0);
  if (keep + light > 0) mix(keep / (keep + light), "white");
  mix(keep + light, "black");
  mix(part("shade", 100000), "black");
  mix(part("tint", 100000), "white");
  mix(1 - part("alpha", 0), "transparent"); // Unlike in drawings, how much shines through.
  return result;
}

function fill(element: Element): string | null {
  if (child(element, "noFill")) return "transparent";
  const gradient = child(element, "gradFill");
  if (!gradient) return color(child(element, "solidFill"));
  const stops = children(child(gradient, "gsLst"), "gs").map((stop) => ({ at: number(stop, "pos") / 1000, color: color(stop) })).filter((stop) => stop.color).sort((a, b) => a.at - b.at);
  if (stops.length < 2) return stops[0]?.color ?? null;
  const list = stops.map((stop) => `${stop.color} ${round(stop.at)}%`).join(", ");
  if (child(gradient, "path")) return `radial-gradient(${list})`;
  return `linear-gradient(${round(number(child(gradient, "lin"), "ang") / 60000 + 90)}deg, ${list})`;
}

/** What a w14 element says, in lengths for letters of 72 points. */
function describe(element: Element): [keyof Effects, string | null] | null {
  switch (element.localName) {
    case "textOutline": {
      const width = number(element, "w", 9525) / EMU;
      const line = child(element, "noFill") ? null : child(element, "gradFill") ? color(children(child(element, "gradFill", "gsLst"), "gs")[0] ?? null) : color(child(element, "solidFill"));
      return ["stroke", line && width > 0 ? `${round(width)}|${line}` : null];
    }
    case "shadow": {
      const angle = number(element, "dir") / 60000 * Math.PI / 180;
      const far = number(element, "dist") / EMU;
      const tone = color(element);
      return ["cast", tone && [round(far * Math.cos(angle)), round(far * Math.sin(angle)), round(number(element, "blurRad") / EMU), tone].join("|")];
    }
    case "glow": {
      const tone = color(element);
      const radius = number(element, "rad") / EMU;
      return ["glow", tone && radius > 0 ? `${round(radius)}|${tone}` : null];
    }
    case "reflection": return ["mirror", [number(element, "dist") / EMU, number(element, "stA", 100000) / 100000, number(element, "endA") / 100000, number(element, "endPos", 100000) / 1000].map(round).join("|")];
    case "textFill": return ["fill", fill(element)];
    default: return null;
  }
}

function read(element: Element) {
  if ((element as { namespaceUri?: string }).namespaceUri !== W14) return null;
  const found = describe(element);
  return found && { localName: `alwrite:${found[0]}`, attributes: { value: found[1] ?? "" } };
}

function draw(style: CSSStyleDeclaration, run: Run, scale: number) {
  const { effects } = run;
  if (!effects) return;
  const px = (points: number) => `${round(points * scale)}px`;
  const size = run.fontSizePt;
  /** Word draws effects smaller on smaller letters; the editor leaves room by the same rule. */
  const near = (points: string) => px(Number(points) * (size / 72) ** 0.7);
  const shadows: string[] = [];
  const paint = (value: string) => style.setProperty("-webkit-text-fill-color", value);
  const stroke = (width: string, tone: string) => { style.setProperty("-webkit-text-stroke-width", width); style.setProperty("-webkit-text-stroke-color", tone); };

  if (effects.fill?.includes("gradient(")) {
    // A background of its own would lie over the letters.
    if (!run.highlight && !run.shading) {
      style.backgroundImage = effects.fill;
      style.setProperty("-webkit-background-clip", "text");
      paint("transparent");
    }
  } else if (effects.fill === "transparent") paint("transparent");
  else if (effects.fill) style.color = effects.fill;

  if (effects.emboss || effects.imprint) {
    // Letters of the paper's colour, seen by their light and shade alone.
    const far = px(Math.max(0.4, size / 40));
    const [light, shade] = effects.emboss ? ["-", ""] : ["", "-"];
    if (!run.color || /^(000000|auto)$/i.test(run.color)) style.color = "#ffffff";
    shadows.push(`${shade}${far} ${shade}${far} 0 #7f7f7f`, `${light}${far} ${light}${far} 0 #d0d0d0`);
  } else {
    if (effects.shadow && !effects.cast) shadows.push(`${px(size / 20)} ${px(size / 20)} ${px(size / 40)} rgb(0 0 0 / 0.4)`);
    if (effects.outline) {
      stroke(px(Math.max(0.35, size / 45)), "currentcolor");
      paint(shadows.length || effects.cast ? "#ffffff" : "transparent");
    }
  }
  if (effects.stroke) {
    const [width, tone] = effects.stroke.split("|");
    stroke(px(Number(width)), tone!);
  }
  if (effects.cast) {
    const [x, y, blur, tone] = effects.cast.split("|");
    shadows.push(`${near(x!)} ${near(y!)} ${near(blur!)} ${tone}`);
  }
  if (effects.glow) {
    const [radius, tone] = effects.glow.split("|");
    const wide = Number(radius);
    for (const part of [0.4, 0.8, 1.2]) shadows.push(`0 0 ${near(String(wide * part))} ${tone}`);
  }
  if (shadows.length) style.textShadow = shadows.join(", ");
  if (effects.mirror) {
    const [far, start, end, reach] = effects.mirror.split("|");
    // It starts below the letters; the box goes on below them by about a fifth of their size.
    const from = `${round(Math.max(0, 85 - Number(reach) * 0.85))}%`;
    const below = px(Number(far) * (size / 72) ** 0.7 - size * 0.4);
    style.setProperty("-webkit-box-reflect", `below ${below} linear-gradient(transparent ${from}, rgb(0 0 0 / ${end}) ${from}, rgb(0 0 0 / ${start}) 85%)`);
    style.setProperty("--mirror", [below, from, start, end].join("|"));
  }
}

/**
 * Chromium writes blurred shadows into a PDF in a way that the Preview of macOS shows as filled boxes.
 * There they become a picture behind the letters. `page` is on the screen, `copy` goes to the printer.
 */
export function shadowsForPaper(page: HTMLElement, copy: HTMLElement) {
  if (!/Chrom/.test(navigator.userAgent)) return;
  const copies = copy.querySelectorAll<HTMLElement>(".layout-run-text");
  page.querySelectorAll<HTMLElement>(".layout-run-text").forEach((run, index) => {
    if (!run.style.textShadow) return;
    const look = getComputedStyle(run);
    const shadows = [...look.textShadow.matchAll(/((?:[a-z]+\([^)]*\)|#?\w+)) (-?[\d.]+)px (-?[\d.]+)px ([\d.]+)px/g)].map(([, tone, x, y, blur]) => ({ tone: tone!, x: Number(x), y: Number(y), blur: Number(blur) }));
    if (!shadows.some((shadow) => shadow.blur > 0)) return;
    const range = document.createRange();
    range.selectNodeContents(run);
    const [box, letters] = [run.getBoundingClientRect(), range.getBoundingClientRect()];
    const around = Math.ceil(Math.max(...shadows.map(({ x, y, blur }) => Math.max(Math.abs(x), Math.abs(y)) + blur * 1.5)));
    const [width, height] = [Math.ceil(box.width) + 2 * around, Math.ceil(box.height) + 2 * around];
    const canvas = document.createElement("canvas");
    const fine = 4; // About 400 dots per inch.
    canvas.width = width * fine;
    canvas.height = height * fine;
    const context = canvas.getContext("2d")!;
    context.scale(fine, fine);
    context.font = `${look.fontStyle} ${look.fontWeight} ${look.fontSize} ${look.fontFamily}`;
    context.fontKerning = look.fontKerning as CanvasFontKerning;
    context.letterSpacing = look.letterSpacing === "normal" ? "0px" : look.letterSpacing;
    context.wordSpacing = look.wordSpacing;
    const text = look.textTransform === "uppercase" ? run.textContent!.toLocaleUpperCase() : run.textContent!;
    const base = around + letters.top - box.top + context.measureText(text).fontBoundingBoxAscent;
    // The letters themselves stay outside the picture. Shadows know nothing of the scale.
    const away = width * 2;
    for (const { tone, x, y, blur } of shadows.reverse()) {
      Object.assign(context, { shadowColor: tone, shadowBlur: blur * fine, shadowOffsetX: (x + away) * fine, shadowOffsetY: y * fine });
      context.fillText(text, around + letters.left - box.left - away, base);
    }
    const target = copies[index]!;
    Object.assign(canvas.style, { position: "absolute", left: `${-around}px`, top: `${-around}px`, width: `${width}px`, height: `${height}px`, zIndex: "-1" });
    Object.assign(target.style, { textShadow: "none", position: target.style.position || "relative", isolation: "isolate" });
    target.append(canvas);
  });
}

/** In a PDF of WebKit reflections become black boxes. There, letters that fade into white paper stand in for them. */
export function mirrorsForPaper(page: HTMLElement) {
  for (const run of page.querySelectorAll<HTMLElement>("[style*='--mirror']")) {
    const [below, from, start, end] = run.style.getPropertyValue("--mirror").split("|");
    run.style.removeProperty("-webkit-box-reflect");
    const mirror = document.createElement("span");
    mirror.textContent = run.textContent;
    const tone = (part: string) => `color-mix(in srgb, currentcolor ${round(Number(part) * 100)}%, white)`;
    Object.assign(mirror.style, { position: "absolute", left: "0", top: `calc(100% + ${below})`, width: "100%", height: "100%", transform: "scaleY(-1)", clipPath: `inset(${from} 0 0 0)`,
      textShadow: "none", backgroundImage: `linear-gradient(${tone(end!)} ${from}, ${tone(start!)} 85%)` });
    mirror.style.setProperty("-webkit-background-clip", "text");
    mirror.style.setProperty("-webkit-text-fill-color", "transparent");
    if (!run.style.position) run.style.position = "relative";
    run.append(mirror);
  }
}

/** Gives the element around the pages the colours of the document's theme. */
export function setTheme(root: HTMLElement, editor: DocxEditorInstance) {
  for (const { slot, hex } of editor.getDocumentThemeColors()) root.style.setProperty(`--theme-${slot}`, `#${hex.replace("#", "")}`);
}

export const textEffects = { read, draw };
Object.assign(globalThis, { alwriteEffects: textEffects });
