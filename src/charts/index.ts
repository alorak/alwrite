// Draws the charts of a document. The editor keeps them in the file but leaves
// a grey box in their place unless something is installed that draws them.

import { findGraphicData, installDrawingRenderers, readOoxmlPart } from "@docx-editor.dev/core/store";
import { escapeXml } from "../formats/xml";
import { t } from "../i18n";
import { drawChart } from "./draw";
import { attribute, children, readChart, type Element, type TextStyle } from "./read";
import { readNewChart } from "./read-new";
import type { Point, Shape, Text } from "./shapes";
import { BOLD, REGULAR } from "./widths";

type Renderers = Parameters<typeof installDrawingRenderers>[0];
type ChartRenderer = NonNullable<Renderers["chart"]>;
type Projection = NonNullable<ReturnType<ChartRenderer>>;
type Component = NonNullable<Projection["vectorShape"]>["components"][number];

const EMU = 12700;
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const emu = (points: readonly Point[]) => points.map(({ x, y }) => ({ x: Math.round(x * EMU), y: Math.round(y * EMU) }));

let canvas: CanvasRenderingContext2D | null | undefined;
function measure(text: string, style: TextStyle): number {
  if (/^(calibri|carlito)\b/i.test(style.font ?? "Calibri")) {
    const widths = style.bold ? BOLD : REGULAR;
    return [...text].reduce((sum, letter) => sum + (widths.get(letter.codePointAt(0)!) || 0.6), 0) * style.size;
  }
  canvas ??= typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  if (!canvas) return text.length * style.size * 0.52;
  canvas.font = `${style.italic ? "italic " : ""}${style.bold ? "bold " : ""}100px ${JSON.stringify(style.font)}, sans-serif`;
  return (canvas.measureText(text).width * style.size) / 100;
}

const component = ({ paths, closed, fill, line }: Shape): Component => ({
  subpathsEmu: paths.map(emu), subpathsClosed: paths.map(() => closed),
  fillHex: fill?.color ?? null, fillAlpha: fill?.alpha ?? 1, strokeHex: line?.color ?? null, strokeAlpha: line?.alpha ?? 1, strokeWidthEmu: line ? Math.round(Math.max(line.width, 0.25) * EMU) : 0,
  strokeCap: "butt", strokeJoin: "round", ...(line?.dash && { strokeDash: line.dash }),
});

/** The editor sets text only as paragraphs, so every label becomes a small text box. */
function boxes(texts: Text[], name: string): Projection["groupTextboxes"] {
  if (!texts.length) return null;
  const xml = texts.map(({ text, style, align }) => {
    const face = style.font && escapeXml(style.font);
    const look = `<w:rPr>${face ? `<w:rFonts w:ascii="${face}" w:hAnsi="${face}" w:cs="${face}"/>` : ""}<w:b w:val="${style.bold ? 1 : 0}"/><w:i w:val="${style.italic ? 1 : 0}"/><w:color w:val="${style.color}"/><w:sz w:val="${Math.max(2, Math.round(style.size * 2))}"/></w:rPr>`;
    return `<w:txbxContent>${text.split("\n").map((line) => `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:left="0" w:right="0" w:firstLine="0"/><w:jc w:val="${align}"/></w:pPr><w:r>${look}<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`).join("")}</w:txbxContent>`;
  }).join("");
  const read = readOoxmlPart(`<w:labels xmlns:w="${W}">${xml}</w:labels>`, { name: `${name}/labels`, contentType: "application/xml" });
  if (!read.ok) return null;
  return children(read.part.root as Element, "txbxContent").map((content, index) => {
    const { x, y, w, h, turn, anchor } = texts[index]!;
    return {
      memberNodeId: `${name}/label${index}`, frameEmu: { x: Math.round(x * EMU), y: Math.round(y * EMU), cx: Math.max(1, Math.round(w * EMU)), cy: Math.max(1, Math.round(h * EMU)) }, rotationDegrees: ((turn % 360) + 360) % 360,
      story: { contentNodeId: content.id, content, insetsEmu: { top: 0, right: 0, bottom: 0, left: 0 }, verticalAnchor: anchor, autofit: "none", fillHex: null, strokeHex: null, strokeWidthEmu: 0 },
    };
  });
}

let locale = "en-US";
const known = new WeakMap<object, Map<string, Projection | null>>();

const render: ChartRenderer = (anchor, extent, context) => {
  const chart = children(findGraphicData(anchor) as Element | null, "chart")[0];
  const old = chart && context.resolveChartPart?.(chart as never);
  const part = old ?? (chart && context.resolveChartexPart?.(chart as never));
  if (!part || !(extent.cx > 0 && extent.cy > 0)) return null;
  const scheme = context.resolveSchemeColor ?? (() => null);
  // The same picture for as long as chart, size, colours and language stay the same.
  const key = [extent.cx, extent.cy, locale, attribute(chart, "id"), ...["accent1", "accent2", "accent3", "tx1", "bg1"].map(scheme)].join();
  let drawn = known.get(part.chartSpace);
  if (!drawn) known.set(part.chartSpace, drawn = new Map());
  if (!drawn.has(key)) drawn.set(key, project());
  return drawn.get(key)!;

  function project(): Projection | null {
    try {
      const [space, face] = [part!.chartSpace as Element, part!.themeFaces.minor];
      const model = old ? readChart(space, scheme as never, face)
        : readNewChart(space, scheme as never, face, { title: t("chartTitle"), increase: t("chartIncrease"), decrease: t("chartDecrease"), total: t("chartTotal") }, locale);
      if (!model) return null;
      const { shapes, texts } = drawChart(model, extent.cx / EMU, extent.cy / EMU, { scheme, locale, measure });
      const components = shapes.map(component);
      return {
        vectorShape: { extentEmu: { cx: extent.cx, cy: extent.cy }, subpathsEmu: components.flatMap((one) => one.subpathsEmu), fillHex: null, strokeHex: null, strokeWidthEmu: 0, components },
        groupTextboxes: boxes(texts, `${part!.partName}@${attribute(chart, "id") ?? ""}`),
      };
    } catch (error) {
      console.error("Drawing a chart failed:", error);
      return null;
    }
  }
};

/** `language` decides how numbers and dates are written. */
export function installCharts(language: string) {
  locale = language;
  installDrawingRenderers({ chart: render });
}
