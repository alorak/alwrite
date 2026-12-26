// Reads a chart (ECMA-376 Part 1, 21.2) from the values stored in the document.
// The workbook behind it is not needed for that.

import { resolveColorNode } from "@docx-editor.dev/core/store";

type ColorNode = Parameters<typeof resolveColorNode>[0];
export type Scheme = Parameters<typeof resolveColorNode>[1];
export type Element = Exclude<ColorNode, { kind: "textValue" }>;

export interface Line { color: string; alpha: number; width: number; dash?: number[] }
export interface Fill { color: string; alpha: number }
/** `undefined` is automatic, `null` is none. */
export interface Look { fill: Fill | null | undefined; line: Line | null | undefined }
export interface TextStyle { size: number; bold: boolean; italic: boolean; color: string; font: string | null; turn: number | null }
export interface Layout { x?: number; y?: number; w?: number; h?: number; inner: boolean }
export interface Label { text: string; style: TextStyle; layout: Layout | null; overlay: boolean }
export interface Labels { value: boolean; percent: boolean; category: boolean; series: boolean; position: string | null; format: string | null; separator: string; style: TextStyle; own: Map<number, Labels | string | null> }
export interface Marker { symbol: string | null; size: number; look: Look }
export interface Data { count: number; values: (string | number | undefined)[]; format: string | null }
export interface Series {
  index: number; order: number; name: string; look: Look; marker: Marker | null; points: Map<number, { look: Look; explosion: number; marker: Marker | null }>;
  categories: Data | null; values: Data; sizes: Data | null; labels: Labels | null; smooth: boolean; explosion: number; trend: Line | null;
  /** Bars that do not start at the axis. */
  spans?: ({ from: number; to: number } | undefined)[];
  boxes?: (Spread | undefined)[]; meanLine?: boolean;
}
/** Half of the values lie in the box, from `low` to `high`; the whiskers reach the last ones that are not far off. */
export interface Spread { low: number; median: number; high: number; from: number; to: number; mean: number | null; dots: number[] }
/** A part of a whole, with its own parts. `point` is the first of its values, `tint` its place in the file. */
export interface Branch { name: string; size: number; point: number; tint: number; parts: Branch[] }
export interface Surface { depth: Axis | null; tilt: number; turn: number; wireframe: boolean; bands: Map<number, Look> }
export interface Plot {
  kind: "bar" | "line" | "area" | "pie" | "doughnut" | "scatter" | "bubble" | "radar" | "surface" | "treemap" | "sunburst"; horizontal: boolean; grouping: string; gap: number; overlap: number; varied: boolean;
  series: Series[]; axes: string[]; angle: number; hole: number; bubbleScale: number; filled: boolean; markers: boolean; highLow: Line | null; upDown: { up: Look; down: Look; gap: number } | null;
  surface?: Surface; tree?: { parts: Branch[]; names: "overlapping" | "banner" | "none" };
  /** What joins the end of one bar with the start of the next. */
  links?: Line;
}
export interface Axis {
  id: string; crossId: string; kind: "category" | "date" | "value"; hidden: boolean; position: string; min: number | null; max: number | null; log: number | null; reversed: boolean;
  step: number | null; grid: Line | null; minorGrid: Line | null; title: Label | null; format: string | null; labels: string; style: TextStyle; line: Line | null; ticks: string;
  crosses: string; crossesAt: number | null; between: boolean; skip: number | null;
}
export interface Chart {
  title: Label | null; legend: { position: string; hidden: Set<number>; style: TextStyle; layout: Layout | null; overlay: boolean } | null;
  plots: Plot[]; axes: Axis[]; area: Look; plotArea: Look; layout: Layout | null; blanks: string;
}

export type Child = ColorNode;
export const isElement = (node: ColorNode): node is Element => node.kind !== "textValue";
export const children = (element: Element | null | undefined, name?: string): Element[] =>
  element ? (element.children as readonly ColorNode[]).filter((node): node is Element => isElement(node) && (!name || node.localName === name)) : [];
export const child = (element: Element | null | undefined, ...path: string[]): Element | null =>
  path.reduce<Element | null>((at, name) => children(at, name)[0] ?? null, element ?? null);
export function attribute(element: Element | null | undefined, name: string): string | null {
  for (const one of (element?.attributes ?? []) as readonly { localName?: string; value?: unknown }[]) if (one.localName === name) return String(one.value);
  return null;
}
export const textOf = (element: Element | null): string => element ? (element.children as readonly ColorNode[]).map((node) => isElement(node) ? textOf(node) : (node as { value: string }).value).join("") : "";
const value = (element: Element | null | undefined, name: string) => attribute(child(element, name), "val");
export const number = (text: string | null | undefined): number | null => text === null || text === undefined || text.trim() === "" || !Number.isFinite(Number(text)) ? null : Number(text);
const numeric = (element: Element | null | undefined, name: string) => number(value(element, name)?.replace("%", ""));
/** A switch: missing means `missing`, without a value it is on. */
export const flag = (element: Element | null | undefined, name: string, missing = false) => {
  const found = child(element, name);
  return found ? !/^(0|false|off)$/.test(attribute(found, "val") ?? "1") : missing;
};

const COLORS = ["srgbClr", "schemeClr", "sysClr", "prstClr", "scrgbClr", "hslClr"];
const DASHES: Record<string, number[]> = { dot: [1, 3], sysDot: [1, 1], dash: [4, 3], sysDash: [3, 1], lgDash: [8, 3], dashDot: [4, 3, 1, 3], sysDashDot: [3, 1, 1, 1], lgDashDot: [8, 3, 1, 3], lgDashDotDot: [8, 3, 1, 3, 1, 3], sysDashDotDot: [3, 1, 1, 1, 1, 1] };
const AXES: Record<string, Axis["kind"]> = { catAx: "category", dateAx: "date", valAx: "value" };
const PLOTS: Record<string, Plot["kind"]> = {
  barChart: "bar", bar3DChart: "bar", lineChart: "line", line3DChart: "line", stockChart: "line", areaChart: "area", area3DChart: "area",
  pieChart: "pie", pie3DChart: "pie", ofPieChart: "pie", doughnutChart: "doughnut", scatterChart: "scatter", bubbleChart: "bubble", radarChart: "radar", surfaceChart: "surface", surface3DChart: "surface",
};
export const MOST_POINTS = 4000;
const MOST_SERIES = 255;

/** How colours, lines and text are read. The older and the newer charts share it. */
export function readLooks(scheme: Scheme) {
  const color = (holder: Element | null): Fill | null => {
    const node = children(holder).find((one) => COLORS.includes(one.localName));
    const found = node ? resolveColorNode(node, scheme) as { hex: string; alpha?: number } | null : null;
    return found ? { color: found.hex, alpha: found.alpha ?? 1 } : null;
  };
  const fill = (holder: Element | null): Fill | null | undefined => {
    if (child(holder, "noFill")) return null;
    const solid = child(holder, "solidFill");
    if (solid) return color(solid) ?? undefined;
    const stops = children(child(holder, "gradFill", "gsLst"), "gs");
    if (stops.length) return color(stops[stops.length >> 1]!) ?? undefined;
    return color(child(holder, "pattFill", "fgClr")) ?? undefined;
  };
  const line = (holder: Element | null, missing: Line | null | undefined): Line | null | undefined => {
    const node = child(holder, "ln");
    if (!node) return missing;
    const paint = fill(node);
    if (paint === null) return null;
    const width = number(attribute(node, "w"));
    if (paint === undefined && width === null && !missing) return missing;
    const dash = DASHES[value(node, "prstDash") ?? ""];
    return { color: paint?.color ?? missing?.color ?? "", alpha: paint?.alpha ?? 1, width: width === null ? missing?.width ?? 0.75 : width / 12700, ...(dash && { dash }) };
  };
  const look = (holder: Element | null): Look => ({ fill: fill(child(holder, "spPr")), line: line(child(holder, "spPr"), undefined) });
  const style = (properties: Element | null, base: TextStyle): TextStyle => {
    const size = number(attribute(properties, "sz"));
    const bold = attribute(properties, "b");
    const italic = attribute(properties, "i");
    const face = attribute(child(properties, "latin"), "typeface");
    return {
      size: size ? size / 100 : base.size, bold: bold === null ? base.bold : /^(1|true)$/.test(bold), italic: italic === null ? base.italic : /^(1|true)$/.test(italic),
      color: color(child(properties, "solidFill"))?.color ?? base.color, font: face && !face.startsWith("+") ? face : base.font, turn: base.turn,
    };
  };
  /** From `txPr` or `rich`: how the first paragraph looks, and how far the text is turned. */
  const styled = (body: Element | null, base: TextStyle): TextStyle => {
    const turn = number(attribute(child(body, "bodyPr"), "rot"));
    const upright = /^vert/.test(attribute(child(body, "bodyPr"), "vert") ?? "") ? attribute(child(body, "bodyPr"), "vert") === "vert270" ? -90 : 90 : null;
    return { ...style(child(body, "p", "pPr", "defRPr"), base), turn: upright ?? (turn === null || Math.abs(turn) > 5400000 ? null : turn / 60000) };
  };
  const layout = (holder: Element | null): Layout | null => {
    const manual = child(holder, "layout", "manualLayout");
    if (!manual) return null;
    const part = (name: "x" | "y" | "w" | "h") => { const at = numeric(manual, name); return at === null ? {} : { [name]: at }; };
    // Without "edge" a place is a distance from where it would be anyway.
    const edge = (name: string) => value(manual, `${name}Mode`) === "edge";
    return { ...(edge("x") && part("x")), ...(edge("y") && part("y")), ...part("w"), ...part("h"), inner: value(manual, "layoutTarget") === "inner" };
  };
  return { color, fill, line, look, style, styled, layout };
}
export const richText = (rich: Element | null) => children(rich, "p").map((p) => children(p).filter((run) => /^(r|fld|br)$/.test(run.localName)).map((run) => run.localName === "br" ? "\n" : textOf(child(run, "t"))).join("")).join("\n");

/** Null when it is a kind of chart that is not drawn here. */
export function readChart(space: Element, scheme: Scheme, font: string | null): Chart | null {
  const { line, look, style, styled, layout } = readLooks(scheme);
  const base = styled(child(space, "txPr"), { size: 10, bold: false, italic: false, color: "000000", font, turn: null });

  const cached = (holder: Element | null): Data | null => {
    if (!holder) return null;
    const reference = child(holder, "strRef") ?? child(holder, "numRef") ?? child(holder, "multiLvlStrRef");
    const cache = reference ? child(reference, "strCache") ?? child(reference, "numCache") ?? child(reference, "multiLvlStrCache") : child(holder, "strLit") ?? child(holder, "numLit");
    if (!cache) return null;
    const numbers = cache.localName.startsWith("num");
    // Of several levels the first one stands next to the axis.
    const points = children(cache.localName === "multiLvlStrCache" ? child(cache, "lvl") : cache, "pt");
    const last = points.reduce((most, pt) => Math.max(most, Number(attribute(pt, "idx") ?? 0) + 1), 0);
    const count = Math.min(MOST_POINTS, Math.max(numeric(cache, "ptCount") ?? 0, last));
    const values: Data["values"] = new Array(count).fill(undefined);
    for (const point of points) {
      const at = Number(attribute(point, "idx") ?? 0);
      const text = textOf(child(point, "v"));
      if (at < count) values[at] = numbers ? number(text) ?? undefined : text;
    }
    return { count, values, format: textOf(child(cache, "formatCode")) || null };
  };
  const label = (holder: Element | null, size: number, fallback: string): Label | null => {
    if (!holder) return null;
    const rich = child(holder, "tx", "rich");
    const start = styled(rich ?? child(holder, "txPr"), { ...base, size: base.size * size, bold: true });
    const run = child(rich, "p", "r", "rPr");
    const text = rich ? richText(rich) : cached(child(holder, "tx"))?.values.filter((one) => one !== undefined).join(" ") ?? fallback;
    return text.trim() ? { text, style: run ? style(run, start) : start, layout: layout(holder), overlay: flag(holder, "overlay") } : null;
  };
  const labels = (holder: Element | null, outer: Labels | null): Labels | null => {
    if (!holder) return outer;
    if (flag(holder, "delete")) return null;
    const own: Labels["own"] = new Map();
    const read = (from: Element, above: Labels | null): Labels => ({
      value: flag(from, "showVal", above?.value), percent: flag(from, "showPercent", above?.percent), category: flag(from, "showCatName", above?.category), series: flag(from, "showSerName", above?.series),
      position: value(from, "dLblPos") ?? above?.position ?? null, format: attribute(child(from, "numFmt"), "sourceLinked") === "1" ? null : attribute(child(from, "numFmt"), "formatCode") ?? above?.format ?? null,
      separator: child(from, "separator") ? textOf(child(from, "separator")) : above?.separator ?? ", ", style: child(from, "txPr") ? styled(child(from, "txPr"), base) : above?.style ?? base, own,
    });
    const all = read(holder, outer);
    for (const one of children(holder, "dLbl")) {
      const at = numeric(one, "idx");
      if (at === null) continue;
      const rich = child(one, "tx", "rich");
      own.set(at, flag(one, "delete") ? null : rich && !children(rich, "p").some((p) => child(p, "fld")) ? richText(rich) : read(one, all));
    }
    return all;
  };
  const marker = (holder: Element | null): Marker | null => holder && { symbol: value(holder, "symbol"), size: numeric(holder, "size") ?? 5, look: look(holder) };

  const chart = child(space, "chart");
  const plotArea = child(chart, "plotArea");
  if (!plotArea) return null;
  const plots: Plot[] = [];
  const surfaces: { node: Element; plot: Plot }[] = [];
  let known = 0;
  for (const node of children(plotArea)) {
    if (!node.localName.endsWith("Chart")) continue;
    const kind = PLOTS[node.localName];
    if (!kind) return null;
    const shared = labels(child(node, "dLbls"), null);
    const series = children(node, "ser").slice(0, MOST_SERIES - known).map((ser, at): Series => {
      const index = numeric(ser, "idx") ?? at;
      const tx = child(ser, "tx");
      return {
        index, order: numeric(ser, "order") ?? at, name: String((cached(tx)?.values.filter((one) => one !== undefined).join(" ") ?? textOf(child(tx, "v"))) || ""),
        look: look(ser), marker: marker(child(ser, "marker")), smooth: flag(ser, "smooth"), explosion: numeric(ser, "explosion") ?? 0,
        points: new Map(children(ser, "dPt").map((point) => [numeric(point, "idx") ?? 0, { look: look(point), explosion: numeric(point, "explosion") ?? numeric(ser, "explosion") ?? 0, marker: marker(child(point, "marker")) }])),
        categories: cached(child(ser, "cat") ?? child(ser, "xVal")), values: cached(child(ser, "val") ?? child(ser, "yVal")) ?? { count: 0, values: [], format: null }, sizes: cached(child(ser, "bubbleSize")),
        labels: labels(child(ser, "dLbls"), shared), trend: child(ser, "trendline") && value(child(ser, "trendline"), "trendlineType") === "linear" ? line(child(ser, "trendline", "spPr"), { color: "", alpha: 1, width: 1.5 }) ?? null : null,
      };
    }).sort((a, b) => a.order - b.order);
    known += series.length;
    const bars = child(node, "upDownBars");
    plots.push({
      kind, series, horizontal: value(node, "barDir") === "bar", grouping: value(node, "grouping") ?? (kind === "bar" ? "clustered" : "standard"), gap: numeric(node, "gapWidth") ?? 150,
      overlap: numeric(node, "overlap") ?? 0, varied: flag(node, "varyColors", kind === "pie" || kind === "doughnut"), axes: children(node, "axId").map((one) => attribute(one, "val") ?? ""),
      angle: numeric(node, "firstSliceAng") ?? 0, hole: numeric(node, "holeSize") ?? 50, bubbleScale: numeric(node, "bubbleScale") ?? 100, filled: value(node, "radarStyle") === "filled",
      markers: kind === "scatter" ? value(node, "scatterStyle") !== "line" : kind === "radar" ? value(node, "radarStyle") === "marker" : flag(node, "marker"),
      highLow: child(node, "hiLowLines") ? line(child(node, "hiLowLines", "spPr"), { color: "404040", alpha: 1, width: 0.75 }) ?? null : null,
      upDown: bars && { up: look(child(bars, "upBars")), down: look(child(bars, "downBars")), gap: numeric(bars, "gapWidth") ?? 150 },
    });
    if (kind === "surface") surfaces.push({ node, plot: plots.at(-1)! });
  }
  if (!plots.some((plot) => plot.series.some((series) => series.values.count))) return null;

  const thin: Line = { color: "868686", alpha: 1, width: 0.75 };
  const readAxis = (node: Element): Axis => {
    const format = child(node, "numFmt");
    const grid = (name: string) => child(node, name) ? line(child(node, name, "spPr"), { ...thin, color: name === "minorGridlines" ? "E0E0E0" : "C8C8C8" }) ?? null : null;
    return {
      id: value(node, "axId") ?? "", crossId: value(node, "crossAx") ?? "", kind: AXES[node.localName] ?? "category", hidden: flag(node, "delete"), position: value(node, "axPos") ?? "b",
      min: numeric(child(node, "scaling"), "min"), max: numeric(child(node, "scaling"), "max"), log: numeric(child(node, "scaling"), "logBase"), reversed: value(child(node, "scaling"), "orientation") === "maxMin",
      step: numeric(node, "majorUnit"), grid: grid("majorGridlines"), minorGrid: grid("minorGridlines"), title: label(child(node, "title"), 1, ""),
      format: attribute(format, "sourceLinked") === "1" ? null : attribute(format, "formatCode"), labels: value(node, "tickLblPos") ?? "nextTo", style: styled(child(node, "txPr"), base),
      line: line(child(node, "spPr"), thin) ?? null, ticks: value(node, "majorTickMark") ?? "out", crosses: value(node, "crosses") ?? "autoZero", crossesAt: numeric(node, "crossesAt"),
      between: value(node, "crossBetween") !== "midCat", skip: numeric(node, "tickLblSkip"),
    };
  };
  const axes = children(plotArea).filter((node) => AXES[node.localName]).map(readAxis);
  const view = child(chart, "view3D");
  for (const { node, plot } of surfaces) {
    const depth = child(plotArea, "serAx");
    const flat = node.localName === "surfaceChart";
    plot.surface = {
      depth: depth && readAxis(depth), tilt: numeric(view, "rotX") ?? (flat ? 90 : 15), turn: numeric(view, "rotY") ?? (flat ? 0 : 20), wireframe: flag(node, "wireframe"),
      bands: new Map(children(child(node, "bandFmts"), "bandFmt").map((band) => [numeric(band, "idx") ?? 0, look(band)])),
    };
  }

  const only = plots.length === 1 && plots[0]!.series.length === 1 ? plots[0]!.series[0]!.name : "";
  const legend = child(chart, "legend");
  return {
    title: flag(chart, "autoTitleDeleted") && !child(chart, "title") ? null : label(child(chart, "title"), 1.8, only),
    legend: legend && {
      position: value(legend, "legendPos") ?? "r", style: styled(child(legend, "txPr"), base), layout: layout(legend), overlay: flag(legend, "overlay"),
      hidden: new Set(children(legend, "legendEntry").filter((entry) => flag(entry, "delete")).map((entry) => numeric(entry, "idx") ?? -1)),
    },
    plots, axes, area: look(space), plotArea: look(plotArea), layout: layout(plotArea), blanks: value(chart, "dispBlanksAs") ?? "gap",
  };
}
