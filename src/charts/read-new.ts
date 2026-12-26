// Reads the kinds of charts that came with Office 2016 ([MS-ODRAWXML] 2.24.3): waterfall,
// funnel, histogram, Pareto, box and whisker, treemap and sunburst. Maps are not drawn here.

import { formatNumber } from "./format";
import { attribute, child, children, MOST_POINTS, number, readLooks, richText, textOf, type Axis, type Branch, type Chart, type Data, type Element, type Label, type Labels, type Line, type Look, type Plot, type Scheme, type Series, type Spread, type TextStyle } from "./read";

export interface Names { title: string; increase: string; decrease: string; total: string }

const NONE: Look = { fill: undefined, line: undefined };
const GREY = "595959";
const THIN: Line = { color: "D9D9D9", alpha: 1, width: 0.75 };
const on = (element: Element | null, name: string) => /^(1|true)$/.test(attribute(element, name) ?? "");
const sum = (values: number[]) => values.reduce((total, one) => total + one, 0);
const known = (values: Data["values"]) => values.filter((one): one is number => typeof one === "number");

interface Levels { count: number; levels: (string | undefined)[][]; values: (number | undefined)[]; format: string | null }

function readData(data: Element | null): Levels {
  const strings = children(data, "strDim")[0] ?? null;
  const numbers = children(data, "numDim").find((dim) => /^(val|size)$/.test(attribute(dim, "type") ?? "")) ?? children(data, "numDim")[0] ?? null;
  const level = (lvl: Element | undefined) => {
    const points = children(lvl, "pt");
    const count = Math.min(MOST_POINTS, Math.max(number(attribute(lvl, "ptCount")) ?? 0, ...points.slice(-1).map((pt) => Number(attribute(pt, "idx")) + 1)));
    const values: (string | undefined)[] = new Array(count).fill(undefined);
    for (const pt of points) { const at = Number(attribute(pt, "idx")); if (at < count) values[at] = textOf(pt); }
    return values;
  };
  const amounts = level(children(numbers, "lvl")[0]).map((text) => number(text) ?? undefined);
  const levels = children(strings, "lvl").map(level);
  return { count: Math.max(amounts.length, levels[0]?.length ?? 0), levels, values: amounts, format: attribute(children(numbers, "lvl")[0], "formatCode") };
}

/** The value below which a part of the sorted values lies. */
function quantile(sorted: number[], part: number, inclusive: boolean): number {
  const at = inclusive ? part * (sorted.length - 1) : part * (sorted.length + 1) - 1;
  const low = Math.min(sorted.length - 1, Math.max(0, Math.floor(at)));
  const next = sorted[Math.min(sorted.length - 1, low + 1)]!;
  return sorted[low]! + (next - sorted[low]!) * Math.min(1, Math.max(0, at - low));
}

export function spreadOf(values: number[], { inclusive = false, mean = true, outliers = true, inner = false } = {}): Spread | undefined {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const [low, median, high] = [0.25, 0.5, 0.75].map((part) => quantile(sorted, part, inclusive)) as [number, number, number];
  const near = sorted.filter((one) => one >= low - (high - low) * 1.5 && one <= high + (high - low) * 1.5);
  const far = sorted.filter((one) => !near.includes(one));
  return { low, median, high, from: near[0] ?? low, to: near.at(-1) ?? high, mean: mean ? sum(values) / values.length : null, dots: [...(outliers ? far : []), ...(inner ? near : [])] };
}

/** Puts values into ranges of the same width. */
export function binsOf(values: number[], binning: Element | null, say: (value: number) => string): { name: string; count: number }[] {
  const [least, most] = [values.reduce((a, b) => Math.min(a, b), Infinity), values.reduce((a, b) => Math.max(a, b), -Infinity)];
  const limit = (name: string) => number(attribute(binning, name));
  const [under, over] = [limit("underflow"), limit("overflow")];
  const [from, to] = [under ?? least, over ?? most];
  const mean = sum(values) / values.length;
  const deviation = Math.sqrt(sum(values.map((one) => (one - mean) ** 2)) / Math.max(1, values.length - 1));
  const given = child(binning, "binCount");
  const amount = given ? number(attribute(given, "val") ?? textOf(given)) : null;
  const wide = child(binning, "binSize");
  let size = (wide ? number(attribute(wide, "val") ?? textOf(wide)) : null) ?? (amount ? (to - from) / Math.max(1, amount) : Number(((3.5 * deviation) / Math.cbrt(values.length)).toPrecision(2)));
  if (!(size > 0)) size = to - from || 1;
  const count = Math.min(500, Math.max(1, amount && !wide ? Math.round(amount) : Math.ceil((to - from) / size - 1e-9)));
  // Closed on the right unless the file says otherwise; the first one takes both of its ends.
  const left = attribute(binning, "intervalClosed") === "l";
  const bins = Array.from({ length: count }, (_, i) => {
    const [a, b] = [Number((from + i * size).toPrecision(10)), Number((from + (i + 1) * size).toPrecision(10))];
    return { name: left ? `[${say(a)}, ${say(b)}${i === count - 1 ? "]" : ")"}` : `${i ? "(" : "["}${say(a)}, ${say(b)}]`, count: 0 };
  });
  const below = { name: `${left ? "<" : "≤"} ${say(from)}`, count: 0 };
  const beyond = { name: `${left ? "≥" : ">"} ${say(to)}`, count: 0 };
  for (const one of values) {
    if (under !== null && (left ? one < from : one <= from)) { below.count++; continue; }
    if (over !== null && (left ? one >= to : one > to)) { beyond.count++; continue; }
    const at = (one - from) / size;
    bins[Math.min(count - 1, Math.max(0, left ? Math.floor(at + 1e-9) : Math.ceil(at - 1e-9) - 1))]!.count++;
  }
  return [...(under !== null ? [below] : []), ...bins, ...(over !== null ? [beyond] : [])];
}

/** Null when it is a kind of chart that is not drawn here. */
export function readNewChart(space: Element, scheme: Scheme, font: string | null, names: Names, locale: string): Chart | null {
  const { fill, line, style, styled } = readLooks(scheme);
  const look = (holder: Element | null): Look => ({ fill: fill(child(holder, "spPr")), line: line(child(holder, "spPr"), undefined) });
  const base = styled(child(space, "txPr"), { size: 9, bold: false, italic: false, color: GREY, font, turn: null });
  const chart = child(space, "chart");
  const plotArea = child(chart, "plotArea");
  const label = (holder: Element | null, size: number, fallback: string): Label | null => {
    if (!holder) return null;
    const rich = child(holder, "tx", "rich");
    const start = styled(rich ?? child(holder, "txPr"), { ...base, size });
    const run = child(rich, "p", "r", "rPr");
    const text = (rich ? richText(rich) : textOf(child(holder, "tx", "txData", "v"))).trim() || fallback;
    return text ? { text, style: run ? style(run, start) : start, layout: null, overlay: on(holder, "overlay") } : null;
  };
  const labels = (holder: Element | null, text: TextStyle, position: string): Labels | null => {
    if (!holder) return null;
    const read = (from: Element, above: Labels | null): Labels => {
      const shown = child(from, "visibility");
      const format = child(from, "numFmt");
      return {
        value: shown ? on(shown, "value") : above?.value ?? true, category: shown ? on(shown, "categoryName") : above?.category ?? false, series: shown ? on(shown, "seriesName") : above?.series ?? false, percent: false,
        position: attribute(from, "pos") ?? above?.position ?? position, format: on(format, "sourceLinked") ? null : attribute(format, "formatCode") ?? above?.format ?? null,
        separator: textOf(child(from, "separator")) || above?.separator || ", ", style: styled(child(from, "txPr"), above?.style ?? text), own,
      };
    };
    const own: Labels["own"] = new Map();
    const all = read(holder, null);
    for (const one of children(holder, "dataLabel")) own.set(Number(attribute(one, "idx")), read(one, all));
    for (const one of children(holder, "dataLabelHidden")) own.set(Number(attribute(one, "idx")), null);
    return all;
  };

  const all = children(child(plotArea, "plotAreaRegion"), "series").filter((one) => !on(one, "hidden"));
  const kind = attribute(all[0], "layoutId");
  const datas = new Map(children(child(space, "chartData"), "data").map((data) => [attribute(data, "id"), data]));
  const dataOf = (ser: Element) => readData(datas.get(attribute(child(ser, "dataId"), "val")) ?? null);
  const nameOf = (ser: Element) => textOf(child(ser, "tx", "txData", "v")) || (child(ser, "tx", "rich") ? richText(child(ser, "tx", "rich")) : "");
  const strings = (values: (string | undefined)[]): Data => ({ count: values.length, values, format: null });
  const makeSeries = (ser: Element | null, index: number, values: Data, categories: Data | null, text: Labels | null): Series => ({
    index, order: index, name: ser ? nameOf(ser) : "", look: ser ? look(ser) : NONE, marker: null, categories, values, sizes: null, labels: text, smooth: false, explosion: 0, trend: null,
    points: new Map(children(ser, "dataPt").map((point) => [Number(attribute(point, "idx")), { look: look(point), explosion: 0, marker: null }])),
  });
  const plot = (from: Partial<Plot> & Pick<Plot, "kind" | "series">): Plot => ({ horizontal: false, grouping: "clustered", gap: 150, overlap: 0, varied: false, axes: ["0", "1"], angle: 0, hole: 0, bubbleScale: 100, filled: false, markers: false, highLow: null, upDown: null, ...from });

  // ---- Axes
  const nodes = children(plotArea, "axis");
  const readAxis = (node: Element | undefined, id: string, kindOf: Axis["kind"], crossId: string): Axis => {
    const scaling = child(node, "valScaling");
    const grid = (name: string) => child(node, name) ? line(child(node, name, "spPr"), THIN) ?? null : null;
    const format = child(node, "numFmt");
    return {
      id, crossId, kind: kindOf, hidden: !node || on(node, "hidden"), position: kindOf === "value" ? "l" : "b", min: number(attribute(scaling, "min")), max: number(attribute(scaling, "max")), log: null, reversed: false, step: number(attribute(scaling, "majorUnit")),
      grid: grid("majorGridlines"), minorGrid: grid("minorGridlines"), title: label(child(node, "title"), 10, ""), format: on(format, "sourceLinked") ? null : attribute(format, "formatCode"),
      labels: child(node, "tickLabels") ? "nextTo" : "none", style: styled(child(node, "txPr"), base), line: line(child(node, "spPr"), kindOf === "value" ? null : THIN) ?? null, ticks: "none",
      crosses: "autoZero", crossesAt: null, between: true, skip: null,
    };
  };
  const bottom = nodes.find((node) => child(node, "catScaling")) ?? nodes[0];
  const sides = nodes.filter((node) => node !== bottom);
  const across = readAxis(bottom, "0", "category", "1");
  // Names stay below the plot, also where bars go down.
  across.labels = across.labels === "none" ? "none" : "low";
  const up = readAxis(sides[0], "1", "value", "0");
  const gap = Math.max(0, (number(attribute(child(bottom, "catScaling"), "gapWidth")) ?? 0.5) * 100);

  const plots: Plot[] = [];
  const axes: Axis[] = [across, up];
  const first = all[0]!;
  if (kind === "waterfall") {
    const { levels, values, format, count } = dataOf(first);
    const totals = new Set(children(child(first, "layoutPr", "subtotals"), "idx").map((idx) => Number(attribute(idx, "val"))));
    const categories = levels[0] ? strings(levels[0]) : null;
    const text = labels(child(first, "dataLabels"), base, "outEnd");
    let height = 0;
    const spans = Array.from({ length: count }, (_, at) => {
      const amount = values[at] ?? 0;
      const from = totals.has(at) ? 0 : height;
      return { from, to: (height = totals.has(at) ? amount : height + amount) };
    });
    const split = (index: number, name: string, mine: (at: number) => boolean) => ({
      ...makeSeries(first, index, { count, format, values: values.map((one, at) => mine(at) ? one : undefined) }, categories, text), name,
      spans: spans.map((span, at) => mine(at) && values[at] !== undefined ? span : undefined),
    });
    const lines = child(first, "layoutPr", "visibility");
    plots.push(plot({ kind: "bar", gap, series: [
      split(0, names.increase, (at) => !totals.has(at) && (values[at] ?? 0) >= 0), split(1, names.decrease, (at) => !totals.has(at) && (values[at] ?? 0) < 0), split(2, names.total, (at) => totals.has(at)),
    ], grouping: "stacked", ...(attribute(lines, "connectorLines") !== "0" && { links: { color: "7F7F7F", alpha: 1, width: 0.5 } }) }));
  } else if (kind === "funnel") {
    const { levels, values, format, count } = dataOf(first);
    const most = Math.max(1e-9, ...known(values).map(Math.abs));
    plots.push(plot({ kind: "bar", horizontal: true, gap, grouping: "stacked", series: [{
      ...makeSeries(first, 0, { count, values, format }, levels[0] ? strings(levels[0]) : null, labels(child(first, "dataLabels"), base, "ctr")),
      spans: values.map((one) => one === undefined ? undefined : { from: -Math.abs(one) / 2, to: Math.abs(one) / 2 }),
    }] }));
    Object.assign(across, { reversed: true, position: "l", line: null });
    Object.assign(up, { hidden: true, grid: null, min: -most / 2, max: most / 2, position: "b" });
  } else if (kind === "clusteredColumn") {
    const { levels, values, format } = dataOf(first);
    const numbers = known(values);
    if (!numbers.length) return null;
    const sorted = all.some((ser) => attribute(ser, "layoutId") === "paretoLine");
    let columns: { name: string; count: number }[];
    if (child(first, "layoutPr", "binning") || !levels[0]) columns = binsOf(numbers, child(first, "layoutPr", "binning"), (one) => formatNumber(one, format, locale));
    else {
      const groups = new Map<string, number>();
      levels[0].forEach((name, at) => groups.set(name ?? "", (groups.get(name ?? "") ?? 0) + (values[at] ?? 0)));
      columns = [...groups].map(([name, count]) => ({ name, count }));
    }
    if (sorted) columns.sort((a, b) => b.count - a.count);
    const categories = strings(columns.map(({ name }) => name));
    plots.push(plot({ kind: "bar", gap, series: [makeSeries(first, 0, { count: columns.length, values: columns.map(({ count }) => count), format: levels[0] ? format : null }, categories, labels(child(first, "dataLabels"), base, "outEnd"))] }));
    if (sorted) {
      const total = sum(columns.map(({ count }) => count)) || 1;
      let reached = 0;
      const pareto = all.find((ser) => attribute(ser, "layoutId") === "paretoLine")!;
      plots.push(plot({ kind: "line", axes: ["2", "3"], series: [makeSeries(pareto, 1, { count: columns.length, values: columns.map(({ count }) => (reached += count) / total), format: "0%" }, categories, null)] }));
      axes.push({ ...across, id: "2", crossId: "3", hidden: true, title: null }, { ...readAxis(sides[1], "3", "value", "2"), position: "r", crosses: "max", min: 0, max: 1, grid: null, format: "0%" });
    }
  } else if (kind === "boxWhisker") {
    const datas = all.map(dataOf);
    const groups = [...new Set(datas.flatMap(({ levels }) => levels[0]?.map((name) => name ?? "") ?? [""]))];
    const lines = all.map((ser) => child(ser, "layoutPr", "visibility"));
    plots.push(plot({ kind: "bar", gap, series: all.map((ser, index) => {
      const { levels, values, format } = datas[index]!;
      const inclusive = attribute(child(ser, "layoutPr", "statistics"), "quartileMethod") === "inclusive";
      const shown = lines[index]!;
      return {
        ...makeSeries(ser, index, { count: groups.length, values: [], format }, strings(groups), null), meanLine: on(shown, "meanLine"),
        boxes: groups.map((group) => spreadOf(known(values.filter((_, at) => (levels[0]?.[at] ?? "") === group)), { inclusive, mean: attribute(shown, "meanMarker") !== "0", outliers: attribute(shown, "outliers") !== "0", inner: on(shown, "nonoutliers") })),
      };
    }) }));
    across.crosses = "min";
    if (groups.length === 1 && !groups[0]) across.labels = "none";
  } else if (kind === "treemap" || kind === "sunburst") {
    const { levels, values, format, count } = dataOf(first);
    // The last level is the outermost one; a name that is missing ends the branch early.
    const outward = [...levels].reverse();
    const root: Branch = { name: "", size: 0, point: 0, tint: 0, parts: [] };
    for (let at = 0; at < count; at++) {
      const size = values[at];
      if (!size || size < 0) continue;
      let branch = root;
      for (const level of outward) {
        const name = level[at]?.trim();
        if (!name) continue;
        const last = !outward.slice(outward.indexOf(level) + 1).some((next) => next[at]?.trim());
        let next = last ? undefined : branch.parts.find((part) => part.name === name && part.parts.length);
        if (!next) branch.parts.push(next = { name, size: 0, point: at, tint: branch.parts.length, parts: [] });
        next.size += size;
        branch = next;
      }
      if (branch === root) root.parts.push({ name: "", size, point: at, tint: root.parts.length, parts: [] });
    }
    const order = (branches: Branch[]) => {
      // A value without a name of its own belongs to the branch that has parts with names.
      for (const loose of branches.filter((branch) => branch.name && !branch.parts.length)) {
        const home = branches.find((branch) => branch.name === loose.name && branch.parts.length);
        if (!home) continue;
        home.parts.push({ ...loose, name: "" });
        home.size += loose.size;
        branches.splice(branches.indexOf(loose), 1);
      }
      branches.sort((a, b) => b.size - a.size);
      branches.forEach((branch) => order(branch.parts));
    };
    order(root.parts);
    if (!root.parts.length) return null;
    const parent = attribute(child(first, "layoutPr", "parentLabelLayout"), "val");
    plots.push(plot({ kind, series: [makeSeries(first, 0, { count, values, format }, null, labels(child(first, "dataLabels"), { ...base, color: "FFFFFF" }, "ctr"))], tree: { parts: root.parts, names: parent === "banner" || parent === "none" ? parent : "overlapping" } }));
  } else return null;
  if (!plots.some((one) => one.series.some((series) => series.values.count))) return null;

  const legend = child(chart, "legend");
  return {
    title: label(child(chart, "title"), 14, names.title), plots, axes, area: look(space), plotArea: look(child(plotArea, "plotAreaRegion", "plotSurface")), layout: null, blanks: "gap",
    legend: legend && { position: attribute(legend, "pos") ?? "r", hidden: new Set(), style: styled(child(legend, "txPr"), base), layout: null, overlay: on(legend, "overlay") },
  };
}
