// Turns a chart into plain shapes and lines of text. All sizes are in points.

import { formatNumber } from "./format";
import type { Axis, Chart, Data, Fill, Labels, Line, Look, Marker, Plot, Series, TextStyle } from "./read";

export interface Point { x: number; y: number }
export interface Shape { paths: Point[][]; closed: boolean; fill: Fill | null; line: Line | null }
export interface Box { x: number; y: number; w: number; h: number }
export interface Text extends Box { text: string; style: TextStyle; align: "left" | "center" | "right"; anchor: "top" | "center" | "bottom"; turn: number }
export interface Room { scheme: (name: string) => string | null; locale: string; measure: (text: string, style: TextStyle) => number }

const PAD = 7;
const GAP = 4;
const row = (style: TextStyle) => style.size * 1.25;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const within = (at: Point, box: Box) => at.x >= box.x - 1 && at.x <= box.x + box.w + 1 && at.y >= box.y - 1 && at.y <= box.y + box.h + 1;
const tidy = (value: number) => Number(value.toPrecision(12));
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

interface Scale { min: number; max: number; ticks: number[]; minor: number[]; at: (value: number) => number }

function makeScale(axis: Axis | undefined, low: number, high: number, length: number, size: number, exact = false): Scale {
  if (!(low <= high)) { low = 0; high = 1; }
  const turn = (at: number) => axis?.reversed ? 1 - at : at;
  if (axis?.log && axis.log > 1) {
    const power = (value: number) => Math.log(value) / Math.log(axis.log!);
    const first = Math.floor(power(axis.min && axis.min > 0 ? axis.min : low > 0 ? low : 1) + 1e-9);
    const last = Math.max(first + 1, Math.ceil(power(axis.max && axis.max > 0 ? axis.max : Math.max(high, 1)) - 1e-9));
    const ticks = Array.from({ length: Math.min(60, last - first + 1) }, (_, i) => axis.log! ** (first + i));
    return { min: axis.log ** first, max: axis.log ** last, ticks, minor: [], at: (value) => turn(value > 0 ? (power(value) - first) / (last - first) : 0) };
  }
  // As in a spreadsheet: starts at zero unless all values lie close together.
  if (!exact) {
    if (low === high) { if (low > 0) low = 0; else if (high < 0) high = 0; else high = 1; }
    if (low > 0 && (high - low) / high > 1 / 6) low = 0;
    if (high < 0 && (high - low) / -low > 1 / 6) high = 0;
    const spare = (high - low) * 0.05;
    if (high > 0) high += spare;
    if (low < 0) low -= spare;
    else if (low > 0) low -= (high - low) / 2;
  }
  const from = axis?.min ?? low;
  const to = Math.max(axis?.max ?? high, from + 1e-9);
  const most = clamp(length / (size * 1.9), 2, 9);
  const rough = (to - from) / most;
  const ten = 10 ** Math.floor(Math.log10(rough));
  let step = axis?.step && axis.step > 0 && (to - from) / axis.step <= 200 ? axis.step : tidy([1, 2, 5, 10].find((times) => times * ten >= rough * 0.999)! * ten);
  if (exact && !axis?.step) step = [0.1, 0.2, 0.25, 0.5].find((one) => one >= rough) ?? 0.5;
  const min = axis?.min ?? tidy(Math.floor(from / step + 1e-9) * step);
  const max = axis?.max ?? tidy(Math.ceil(to / step - 1e-9) * step);
  const ticks: number[] = [];
  for (let i = 0; i <= 250 && min + i * step <= max + step * 1e-6; i++) ticks.push(tidy(min + i * step));
  return { min, max, ticks, minor: ticks.slice(0, -1).flatMap((tick) => [1, 2, 3, 4].map((part) => tick + (step * part) / 5)), at: (value) => turn((value - min) / (max - min || 1)) };
}

/** Breaks text the way the page will, to know how high it gets. */
function lines(text: string, style: TextStyle, width: number, measure: Room["measure"]): number {
  return text.split("\n").reduce((count, paragraph) => {
    let used = 0;
    let rows = 1;
    for (const word of paragraph.split(/(?<=\s)/)) {
      const wide = measure(word, style);
      if (used && used + wide > width) { rows++; used = 0; }
      used += wide;
    }
    return count + rows;
  }, 0);
}

/** As much of a text as fits into one line. */
function shorten(text: string, style: TextStyle, width: number, measure: Room["measure"]): string {
  if (measure(text, style) <= width) return text;
  let end = text.length;
  while (end > 1 && measure(`${text.slice(0, end)}…`, style) > width) end--;
  return `${text.slice(0, end).trimEnd()}…`;
}

const arc = (cx: number, cy: number, radius: number, from: number, to: number): Point[] => {
  const steps = Math.max(2, Math.ceil(Math.abs(to - from) / (Math.PI / 60)));
  return Array.from({ length: steps + 1 }, (_, i) => { const angle = from + ((to - from) * i) / steps; return { x: cx + radius * Math.sin(angle), y: cy - radius * Math.cos(angle) }; });
};
const rectangle = ({ x, y, w, h }: Box): Point[] => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];

function smooth(points: Point[]): Point[] {
  if (points.length < 3) return points;
  const out = [points[0]!];
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b, c, d] = [points[i - 1] ?? points[i]!, points[i]!, points[i + 1]!, points[i + 2] ?? points[i + 1]!];
    for (let part = 1; part <= 10; part++) {
      const t = part / 10;
      const curve = (p: number, q: number, r: number, s: number) => 0.5 * (2 * q + (r - p) * t + (2 * p - 5 * q + 4 * r - s) * t * t + (3 * q - p - 3 * r + s) * t * t * t);
      out.push({ x: curve(a.x, b.x, c.x, d.x), y: curve(a.y, b.y, c.y, d.y) });
    }
  }
  return out;
}

const SYMBOLS = ["diamond", "square", "triangle", "x", "star", "circle", "plus", "dot", "dash"];
function symbol(name: string, { x, y }: Point, size: number): { paths: Point[][]; closed: boolean } {
  const r = size / 2;
  const cross = [[{ x: x - r, y: y - r }, { x: x + r, y: y + r }], [{ x: x - r, y: y + r }, { x: x + r, y: y - r }]];
  const upright = [[{ x: x - r, y }, { x: x + r, y }], [{ x, y: y - r }, { x, y: y + r }]];
  switch (name) {
    case "square": return { paths: [rectangle({ x: x - r, y: y - r, w: size, h: size })], closed: true };
    case "diamond": return { paths: [[{ x, y: y - r }, { x: x + r, y }, { x, y: y + r }, { x: x - r, y }]], closed: true };
    case "triangle": return { paths: [[{ x, y: y - r }, { x: x + r, y: y + r }, { x: x - r, y: y + r }]], closed: true };
    case "dash": return { paths: [rectangle({ x: x - r, y: y - r / 4, w: size, h: r / 2 })], closed: true };
    case "x": return { paths: cross, closed: false };
    case "plus": return { paths: upright, closed: false };
    case "star": return { paths: [...cross, ...upright.slice(1)], closed: false };
    default: return { paths: [arc(x, y, name === "dot" ? r / 2 : r, 0, Math.PI * 2)], closed: true };
  }
}

/** The pieces of a line that lie in the box. */
function cutLine(path: Point[], box: Box): Point[][] {
  const pieces: Point[][] = [];
  let joined = false;
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1]!, path[i]!];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    let [from, to] = [0, 1];
    for (const [step, room] of [[-dx, a.x - box.x], [dx, box.x + box.w - a.x], [-dy, a.y - box.y], [dy, box.y + box.h - a.y]] as const) {
      if (step === 0) { if (room < 0) to = -1; }
      else if (step < 0) from = Math.max(from, room / step);
      else to = Math.min(to, room / step);
    }
    if (from > to) { joined = false; continue; }
    const at = (part: number) => ({ x: a.x + dx * part, y: a.y + dy * part });
    if (joined && from === 0) pieces.at(-1)!.push(at(to));
    else pieces.push([at(from), at(to)]);
    joined = to === 1;
  }
  return pieces;
}

/** What is left of an area within the box. */
function cutArea(path: Point[], box: Box): Point[] {
  const sides: ["x" | "y", number, 1 | -1][] = [["x", box.x, 1], ["x", box.x + box.w, -1], ["y", box.y, 1], ["y", box.y + box.h, -1]];
  return sides.reduce((points, [axis, edge, sign]) => points.flatMap((b, i) => {
    const a = points.at(i - 1)!;
    const [inA, inB] = [(a[axis] - edge) * sign >= 0, (b[axis] - edge) * sign >= 0];
    const part = (edge - a[axis]) / (b[axis] - a[axis]);
    return [...(inA !== inB ? [{ x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part }] : []), ...(inB ? [b] : [])];
  }), path);
}

export function drawChart(chart: Chart, width: number, height: number, room: Room): { shapes: Shape[]; texts: Text[] } {
  const shapes: Shape[] = [];
  const texts: Text[] = [];
  const { measure, locale } = room;
  const write = (text: string, style: TextStyle, box: Box, align: Text["align"] = "center", anchor: Text["anchor"] = "center", turn = 0) => { if (text.trim()) texts.push({ ...box, text, style, align, anchor, turn }); };
  const shape = (paths: Point[][], closed: boolean, fill: Fill | null | undefined, line: Line | null | undefined, clip?: Box) => {
    // The editor clips shadows only, so what an axis leaves out is cut off here.
    const drawn = (!clip ? paths : closed ? paths.map((path) => cutArea(path, clip)) : paths.flatMap((path) => cutLine(path, clip))).filter((path) => path.length > 1);
    if (drawn.length && (fill || line)) shapes.push({ paths: drawn, closed, fill: fill ?? null, line: line ?? null });
  };

  // ---- Colours of the series
  const automatic = (index: number): string => {
    const hex = room.scheme(`accent${(index % 6) + 1}`) ?? ["4472C4", "ED7D31", "A5A5A5", "FFC000", "5B9BD5", "70AD47"][index % 6]!;
    const shade = [1, 0.6, 1.35, 0.8, 0.45][Math.floor(index / 6) % 5]!;
    return hex.replace(/../g, (two) => { const part = parseInt(two, 16); return Math.round(shade <= 1 ? part * shade : 255 - (255 - part) / shade).toString(16).padStart(2, "0"); }).toUpperCase();
  };
  const isLine = (plot: Plot) => plot.kind === "line" || plot.kind === "scatter" || (plot.kind === "radar" && !plot.filled);
  const paint = (plot: Plot, series: Series, point?: number): { fill: Fill | null; line: Line | null } => {
    const own = point === undefined ? undefined : series.points.get(point)?.look;
    const varied = plot.varied && plot.series.length === 1 || plot.kind === "pie" || plot.kind === "doughnut";
    const color = automatic(varied && point !== undefined ? point : series.index);
    const pick = <K extends keyof Look>(key: K): Look[K] => own?.[key] !== undefined ? own[key] : varied && point !== undefined && own ? undefined : series.look[key];
    const fill = pick("fill");
    const line = pick("line");
    const named = (one: Line): Line => ({ ...one, color: one.color || color });
    if (isLine(plot)) return { fill: null, line: line === null ? null : line ? named(line) : { color, alpha: 1, width: 2.25 } };
    return { fill: fill === undefined ? { color, alpha: 1 } : fill, line: line ? named(line) : null };
  };
  const markerOf = (plot: Plot, series: Series, point?: number): { name: string; size: number; fill: Fill | null; line: Line | null } | null => {
    if (!isLine(plot)) return null;
    const given: Marker | null = (point !== undefined && series.points.get(point)?.marker) || series.marker;
    const name = given?.symbol ?? (plot.markers ? "auto" : "none");
    if (name === "none") return null;
    const color = paint(plot, series, point).line?.color ?? automatic(series.index);
    const line = given?.look.line;
    return { name: name === "auto" || name === "picture" ? SYMBOLS[series.index % SYMBOLS.length]! : name, size: given?.size ?? 5, fill: given?.look.fill === undefined ? { color, alpha: 1 } : given.look.fill, line: line === null ? null : line ? { ...line, color: line.color || color } : { color, alpha: 1, width: 0.75 } };
  };
  const drawMarkers = (plot: Plot, series: Series, points: { point: number; x: number; y: number }[], clip?: Box) => {
    for (const at of points) {
      if (clip && !within(at, clip)) continue;
      const mark = markerOf(plot, series, at.point);
      if (!mark) continue;
      const drawn = symbol(mark.name, at, mark.size);
      shape(drawn.paths, drawn.closed, drawn.closed ? mark.fill : null, mark.line);
    }
  };

  // ---- Frame, title, legend
  shape([rectangle({ x: 0, y: 0, w: width, h: height })], true, chart.area.fill === undefined ? { color: room.scheme("bg1") ?? "FFFFFF", alpha: 1 } : chart.area.fill, chart.area.line === undefined ? { color: "D9D9D9", alpha: 1, width: 0.75 } : chart.area.line && { ...chart.area.line, color: chart.area.line.color || "D9D9D9" });
  const free: Box = { x: PAD, y: PAD, w: Math.max(1, width - 2 * PAD), h: Math.max(1, height - 2 * PAD) };
  const take = (side: string, size: number) => {
    const most = (side === "l" || side === "r" ? free.w : free.h) * 0.6;
    const used = Math.min(size, most);
    if (side === "l") { free.x += used; free.w -= used; } else if (side === "r") free.w -= used;
    else if (side === "t") { free.y += used; free.h -= used; } else free.h -= used;
  };
  if (chart.title) {
    const { text, style, layout, overlay } = chart.title;
    const most = width * 0.86;
    const wide = Math.min(most, Math.max(...text.split("\n").map((one) => measure(one, style))) * 1.06 + 6);
    const high = lines(text, style, wide, measure) * row(style);
    const box = { x: layout?.x !== undefined ? layout.x * width : (width - wide) / 2, y: layout?.y !== undefined ? layout.y * height : free.y, w: wide, h: high };
    write(text, style, box, "center", "top");
    if (!overlay) take("t", Math.max(0, box.y + high + GAP * 1.5 - free.y));
  }
  if (chart.legend) {
    const { legend } = chart;
    const entries: { text: string; draw: (box: Box) => void }[] = [];
    let position = 0;
    for (const plot of chart.plots) {
      const single = plot.varied && plot.series.length === 1 || plot.kind === "pie" || plot.kind === "doughnut";
      const rows = single ? Array.from({ length: plot.series[0]?.values.count ?? 0 }, (_, point) => ({ series: plot.series[0]!, point })) : plot.series.map((series) => ({ series, point: undefined }));
      for (const { series, point } of rows) {
        if (legend.hidden.has(position++)) continue;
        const { fill, line } = paint(plot, series, point);
        const mark = markerOf(plot, series, point);
        entries.push({
          text: point === undefined ? series.name || `${series.index + 1}` : say(series.categories, point, locale) || `${point + 1}`,
          draw: (box) => {
            const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
            if (isLine(plot)) {
              shape([[{ x: box.x, y: middle.y }, { x: box.x + box.w, y: middle.y }]], false, null, line);
              if (mark) { const drawn = symbol(mark.name, middle, mark.size); shape(drawn.paths, drawn.closed, drawn.closed ? mark.fill : null, mark.line); }
            } else { const size = Math.min(6, box.h); shape([rectangle({ x: middle.x - size / 2, y: middle.y - size / 2, w: size, h: size })], true, fill, line); }
          },
        });
      }
    }
    if (entries.length) {
      const { style } = legend;
      const key = chart.plots.some(isLine) ? 24 : 9;
      const beside = /^(l|r|tr)$/.test(legend.position);
      const manual = legend.layout;
      const cell = Math.min(beside ? width * 0.4 : width * 0.9, key + GAP + Math.max(...entries.map((entry) => measure(entry.text, style))) * 1.08 + 8);
      const space = manual?.w ? manual.w * width : beside ? cell : free.w;
      const limit = Math.max(1, Math.floor((manual?.h ? manual.h * height : height * (beside ? 0.9 : 0.4)) / row(style)));
      const columns = clamp(Math.max(Math.floor(space / cell), beside ? Math.min(2, Math.ceil(entries.length / limit)) : 1), 1, entries.length);
      const rows = Math.min(limit, Math.ceil(entries.length / columns));
      const wide = Math.max(1, Math.min(cell, manual?.w ? space / columns : cell));
      const box = { w: wide * columns, h: rows * row(style), x: 0, y: 0 };
      box.x = manual?.x !== undefined ? manual.x * width : beside ? (legend.position === "l" ? free.x : free.x + free.w - box.w) : (width - box.w) / 2;
      box.y = manual?.y !== undefined ? manual.y * height : legend.position === "tr" ? free.y : beside ? free.y + (free.h - box.h) / 2 : legend.position === "t" ? free.y : free.y + free.h - box.h;
      const put = (entry: (typeof entries)[number], at: Box) => {
        entry.draw({ x: at.x, y: at.y, w: key, h: at.h });
        write(shorten(entry.text, style, at.w - key - GAP, measure), style, { x: at.x + key + GAP, y: at.y, w: at.w - key - GAP, h: at.h }, "left");
      };
      let used = beside ? box.w : box.h;
      if (beside || manual?.w) entries.slice(0, rows * columns).forEach((entry, index) => put(entry, { x: box.x + (index % columns) * wide, y: box.y + Math.floor(index / columns) * row(style), w: wide, h: row(style) }));
      else {
        // Below or above the plot one follows the other, line by line.
        const flow: { entry: (typeof entries)[number]; w: number }[][] = [[]];
        for (const entry of entries) {
          const w = Math.min(free.w, key + GAP + measure(entry.text, style) * 1.08 + 12);
          if (flow.at(-1)!.length && flow.at(-1)!.reduce((sum, one) => sum + one.w, w) > free.w) flow.push([]);
          flow.at(-1)!.push({ entry, w });
        }
        const shown = flow.slice(0, limit);
        used = shown.length * row(style);
        const top = manual?.y !== undefined ? manual.y * height : legend.position === "t" ? free.y : free.y + free.h - used;
        shown.forEach((one, line) => {
          let x = (width - one.reduce((sum, { w }) => sum + w, 0)) / 2;
          for (const { entry, w } of one) { put(entry, { x, y: top + line * row(style), w, h: row(style) }); x += w; }
        });
      }
      if (!legend.overlay) take(legend.position === "tr" ? "r" : legend.position, used + GAP * 1.5);
    }
  }

  const given = chart.layout;
  const placed: Box | null = given?.x !== undefined && given.y !== undefined && given.w && given.h ? { x: given.x * width, y: given.y * height, w: given.w * width, h: given.h * height } : null;
  const outer = placed && !given!.inner ? placed : free;
  const labelText = (labels: Labels, series: Series, point: number, amount: number, share: number | null) => [
    labels.series && series.name, labels.category && say(series.categories, point, locale), labels.value && formatNumber(amount, labels.format ?? series.values.format, locale),
    labels.percent && share !== null && formatNumber(share, labels.format?.includes("%") ? labels.format : "0%", locale),
  ].filter((part): part is string => Boolean(part)).join(labels.separator);
  /** The text of one point, and how it looks. */
  const labelOf = (series: Series, point: number, amount: number, share: number | null = null): { text: string; labels: Labels } | null => {
    const own = series.labels?.own.get(point);
    if (!series.labels || own === null) return null;
    if (typeof own === "string") return { text: own, labels: series.labels };
    const text = labelText(own ?? series.labels, series, point, amount, share);
    return text ? { text, labels: own ?? series.labels } : null;
  };

  // ---- Round charts
  const round = chart.plots.filter((plot) => plot.kind === "pie" || plot.kind === "doughnut");
  if (round.length) {
    for (const plot of round) {
      const area = placed ?? outer;
      const outside = plot.series.some((series) => series.labels && /^(outEnd|bestFit)$/.test(series.labels.position ?? "bestFit")) && plot.kind === "pie" && plot.series.some((series) => series.labels?.value || series.labels?.percent || series.labels?.category);
      const pull = Math.max(0, ...plot.series.flatMap((series) => [series.explosion, ...[...series.points.values()].map((point) => point.explosion)])) / 100;
      const margin = outside ? row(plot.series[0]!.labels?.style ?? chart.plots[0]!.series[0]!.labels!.style) * 1.3 : 0;
      const radius = Math.max(1, Math.min(area.w, area.h) / 2 - margin) / (1 + Math.min(pull, 1));
      const centre = { x: area.x + area.w / 2, y: area.y + area.h / 2 };
      const rings = plot.kind === "pie" ? plot.series.slice(0, 1) : plot.series;
      const inner = plot.kind === "pie" ? 0 : (radius * clamp(plot.hole, 1, 90)) / 100;
      rings.forEach((series, ring) => {
        const amounts = series.values.values.map((one) => isNumber(one) ? Math.abs(one) : 0);
        const total = amounts.reduce((sum, one) => sum + one, 0);
        if (!total) return;
        const near = inner + ((radius - inner) * ring) / rings.length;
        const far = inner + ((radius - inner) * (ring + 1)) / rings.length;
        let angle = (plot.angle * Math.PI) / 180;
        amounts.forEach((amount, point) => {
          if (!amount) return;
          const next = angle + (amount / total) * Math.PI * 2;
          const middle = (angle + next) / 2;
          const away = (radius * Math.min(100, series.points.get(point)?.explosion ?? series.explosion)) / 100;
          const at = { x: centre.x + away * Math.sin(middle), y: centre.y - away * Math.cos(middle) };
          const whole = next - angle > Math.PI * 2 - 1e-6;
          const { fill, line } = paint(plot, series, point);
          shape(near ? [[...arc(at.x, at.y, far, angle, next), ...arc(at.x, at.y, near, next, angle)]] : [whole ? arc(at.x, at.y, far, angle, next) : [at, ...arc(at.x, at.y, far, angle, next)]], true, fill, line);
          const label = labelOf(series, point, series.values.values[point] as number, amount / total);
          if (label) {
            const { style } = label.labels;
            const wide = measure(label.text, style) * 1.08 + 4;
            const place = label.labels.position ?? "bestFit";
            // "Best fit" goes inside where the slice is wide enough.
            const roomy = (next - angle) * far * 0.7 > wide && far - near > row(style) * 2;
            const out = plot.kind === "pie" && (place === "outEnd" || (place === "bestFit" && !roomy));
            const reach = out ? far + 3 + Math.abs(Math.sin(middle)) * (wide / 2) + Math.abs(Math.cos(middle)) * (row(style) / 2) : place === "inEnd" ? far - row(style) : (near + far) / 2 + (near ? 0 : far * 0.12);
            write(label.text, style, { x: clamp(at.x + reach * Math.sin(middle) - wide / 2, 0, Math.max(0, width - wide)), y: at.y - reach * Math.cos(middle) - row(style) / 2, w: wide, h: row(style) });
          }
          angle = next;
        });
      });
    }
    return { shapes, texts };
  }

  // ---- Radar
  const radars = chart.plots.filter((plot) => plot.kind === "radar");
  if (radars.length) {
    const axis = chart.axes.find((one) => one.kind === "value");
    const names = chart.axes.find((one) => one.kind !== "value");
    const all = radars.flatMap((plot) => plot.series);
    const count = Math.max(1, ...all.map((series) => series.values.count));
    const amounts = all.flatMap((series) => series.values.values.filter(isNumber));
    const area = placed ?? outer;
    const style = names?.style ?? axis?.style ?? all[0]!.labels?.style;
    const first = all.find((series) => series.categories)?.categories ?? null;
    // Long names on one side push the web to the other.
    const beside = (side: number) => style ? Math.max(0, ...Array.from({ length: count }, (_, point) => {
      const lean = Math.sin((point / count) * Math.PI * 2) * side;
      return lean > 0.05 ? measure(say(first, point, locale) || `${point + 1}`, style) * 1.08 + 7 : 0;
    })) : 0;
    const [left, right] = [Math.min(beside(-1), area.w * 0.3), Math.min(beside(1), area.w * 0.3)];
    const above = style ? row(style) * 1.3 : 0;
    const radius = Math.max(1, Math.min((area.w - left - right) / 2, area.h / 2 - above));
    const centre = { x: area.x + left + (area.w - left - right) / 2, y: area.y + area.h / 2 };
    const scale = makeScale(axis, Math.min(...amounts), Math.max(...amounts), radius * 2, axis?.style.size ?? 10);
    const at = (point: number, amount: number): Point => { const angle = (point / count) * Math.PI * 2; const far = clamp(scale.at(amount), 0, 1) * radius; return { x: centre.x + far * Math.sin(angle), y: centre.y - far * Math.cos(angle) }; };
    const web = (amount: number) => Array.from({ length: count }, (_, point) => at(point, amount));
    if (axis?.grid) shape(scale.ticks.slice(1).map(web), true, null, axis.grid);
    if (axis?.line && !axis.hidden) shape(web(scale.max).map((end) => [centre, end]), false, null, axis.line);
    for (const plot of radars) for (const series of plot.series) {
      const points = Array.from({ length: count }, (_, point) => ({ point, amount: series.values.values[point] })).filter((one) => isNumber(one.amount)).map((one) => ({ point: one.point, ...at(one.point, one.amount as number) }));
      const { fill, line } = paint(plot, series);
      shape([points], true, fill, line);
      drawMarkers(plot, series, points);
    }
    if (axis && !axis.hidden && axis.labels !== "none") for (const tick of scale.ticks) {
      const y = centre.y - scale.at(tick) * radius;
      write(formatNumber(tick, axis.format ?? all[0]!.values.format, locale), axis.style, { x: centre.x - 63, y: y - row(axis.style) / 2, w: 60, h: row(axis.style) }, "right");
    }
    if (style && !names?.hidden) for (let point = 0; point < count; point++) {
      const text = say(first, point, locale) || `${point + 1}`;
      const angle = (point / count) * Math.PI * 2;
      const wide = measure(text, style) * 1.08 + 4;
      const far = radius + 3 + Math.abs(Math.sin(angle)) * (wide / 2) + Math.abs(Math.cos(angle)) * (row(style) / 2);
      write(text, style, { x: centre.x + far * Math.sin(angle) - wide / 2, y: centre.y - far * Math.cos(angle) - row(style) / 2, w: wide, h: row(style) });
    }
    return { shapes, texts };
  }

  // ---- Charts with axes. Those that share their axes are drawn on top of each other.
  interface Pair { plots: Plot[]; across: Axis | undefined; up: Axis | undefined; horizontal: boolean; free: boolean }
  const pairs: Pair[] = [];
  for (const plot of chart.plots) {
    const own = plot.axes.map((id) => chart.axes.find((axis) => axis.id === id)).filter((axis): axis is Axis => Boolean(axis));
    const both = plot.kind === "scatter" || plot.kind === "bubble";
    const across = both ? own.find((axis) => /^[bt]$/.test(axis.position)) ?? own[0] : own.find((axis) => axis.kind !== "value");
    const up = own.find((axis) => axis !== across && axis.kind === "value");
    const same = pairs.find((pair) => pair.up === up && pair.across === across && pair.free === both);
    if (same) { same.plots.push(plot); same.horizontal ||= plot.horizontal; } else pairs.push({ plots: [plot], across, up, horizontal: plot.horizontal, free: both });
  }

  interface Side { axis: Axis; vertical: boolean; start: boolean; marks: { at: number; text: string }[]; cells: boolean; size: number; label: number; slant: number; step: number; /** Dates may be left out, names not. */ dated: boolean; /** How far inside the plot the axis stands, from 0 to 1. */ inside: number }
  const sizeUp = pairs.some((pair) => pair.horizontal) ? outer.w * 0.8 : outer.h * 0.8;
  const ready = pairs.map((pair) => {
    const everything = pair.plots.flatMap((plot) => plot.series);
    const count = Math.max(1, ...everything.map((series) => Math.max(series.values.count, pair.free ? 0 : series.categories?.count ?? 0)));
    const names = everything.find((series) => series.categories?.count)?.categories ?? null;
    // Dates stand as far apart as they are, not one next to the other.
    const days = !pair.free && pair.across?.kind === "date" && names?.values.every((one) => one === undefined || isNumber(one)) ? names.values.filter(isNumber) : [];
    const sorted = [...new Set(days)].sort((a, b) => a - b);
    // Counted in days, or in months where the dates are at least that far apart.
    const least = sorted.reduce((gap, day, i) => i ? Math.min(gap, day - sorted[i - 1]!) : gap, Infinity);
    const monthly = least >= 28;
    const step = monthly ? 1 : Math.max(1, least);
    const countOf = (day: number) => monthly ? monthOf(day) : day / step;
    const dated = sorted.length > 1 && countOf(sorted.at(-1)!) - countOf(sorted[0]!) < 20000;
    const slots = dated ? Math.round(countOf(sorted.at(-1)!) - countOf(sorted[0]!)) + 1 : count;
    const slotOf = (point: number) => dated ? isNumber(names!.values[point]) ? countOf(names!.values[point] as number) - countOf(sorted[0]!) : NaN : point;
    const dayOf = (slot: number) => monthly ? addMonths(sorted[0]!, slot) : sorted[0]! + slot * step;
    const between = (pair.up?.between ?? true) || pair.plots.some((plot) => plot.kind === "bar");
    const turn = (at: number) => pair.across?.reversed ? 1 - at : at;
    const place = (slot: number) => turn(between || slots < 2 ? (slot + 0.5) / slots : slot / (slots - 1));

    // Stacked values, from bottom to top.
    const stacks = new Map<Series, { from: number; to: number }[]>();
    let share = false;
    for (const plot of pair.plots) {
      if (!/tacked$/.test(plot.grouping)) continue;
      share ||= plot.grouping === "percentStacked";
      const above = new Array<number>(count).fill(0);
      const below = new Array<number>(count).fill(0);
      const totals = Array.from({ length: count }, (_, point) => plot.series.reduce((sum, series) => sum + Math.abs(Number(series.values.values[point] ?? 0)), 0) || 1);
      for (const series of plot.series) stacks.set(series, Array.from({ length: count }, (_, point) => {
        const raw = series.values.values[point];
        const amount = isNumber(raw) ? plot.grouping === "percentStacked" ? raw / totals[point]! : raw : 0;
        const pile = amount < 0 && plot.kind === "bar" ? below : above;
        const from = pile[point]!;
        return { from, to: (pile[point] = from + amount) };
      }));
    }
    const amounts = everything.flatMap((series) => stacks.get(series)?.flatMap(({ from, to }) => [from, to]) ?? series.values.values.filter(isNumber));
    const low = amounts.reduce((least, one) => Math.min(least, one), Infinity);
    const high = amounts.reduce((most, one) => Math.max(most, one), -Infinity);
    const scale = makeScale(pair.up, share ? Math.min(0, low) : low, share ? 1 : pair.plots.some((plot) => plot.kind === "bubble") ? high + Math.abs(high) * 0.12 : high, sizeUp, pair.up?.style.size ?? 10, share);
    const across = pair.free ? everything.flatMap((series) => series.values.values.map((_, point) => acrossOf(series, point)).filter(isNumber)) : [];
    const wide = pair.free ? makeScale(pair.across, across.reduce((a, b) => Math.min(a, b), Infinity), across.reduce((a, b) => Math.max(a, b), -Infinity), outer.w * 0.45, pair.across?.style.size ?? 10) : null;

    const sides: Side[] = [];
    const upFormat = pair.up?.format ?? (share ? "0%" : everything[0]?.values.format ?? null);
    if (pair.up && !pair.up.hidden) {
      const start = (pair.up.crosses === "max") === Boolean(pair.across?.reversed);
      sides.push({ axis: pair.up, vertical: !pair.horizontal, start: pair.up.labels === "high" ? !start : start, marks: scale.ticks.map((tick) => ({ at: scale.at(tick), text: formatNumber(tick, upFormat, locale) })), cells: false, dated: false, size: 0, label: 0, slant: 0, step: 1, inside: 0 });
    }
    const crossing = pair.across?.crosses === "max" ? scale.max : pair.across?.crosses === "min" ? scale.min : clamp(pair.across?.crossesAt ?? (pair.up?.log ? scale.min : 0), scale.min, scale.max);
    if (pair.across && !pair.across.hidden) {
      const marks = wide ? wide.ticks.map((tick) => ({ at: wide.at(tick), text: formatNumber(tick, pair.across!.format ?? everything[0]?.categories?.format ?? null, locale) }))
        : Array.from({ length: slots }, (_, slot) => ({ at: place(slot), text: dated ? formatNumber(dayOf(slot), pair.across!.format ?? names!.format, locale) : say(names, slot, locale, pair.across!.format) || (names ? "" : `${slot + 1}`) }));
      const line = scale.at(crossing);
      const start = pair.across.labels === "low" ? !pair.up?.reversed : pair.across.labels === "high" ? Boolean(pair.up?.reversed) : line < 0.5 || (line < 1 && !pair.up?.reversed);
      sides.push({ axis: pair.across, vertical: pair.horizontal, start, marks, cells: !wide, dated, size: 0, label: 0, slant: 0, step: 1, inside: pair.across.labels === "nextTo" ? start ? line : 1 - line : 0 });
    }
    return { pair, everything, count, slots, slotOf, place, scale, wide, stacks, sides, crossing, share };
  });

  // Room for the labels: first beside the plot, then below it, where the width counts.
  const sides = ready.flatMap((one) => one.sides);
  const inner = placed && given!.inner ? { ...placed } : { ...outer };
  const titleSize = (side: Side) => side.axis.title && !side.axis.title.overlay ? row(side.axis.title.style) * side.axis.title.text.split("\n").length + GAP : 0;
  const reserve = (side: Side, amount: number) => {
    if (placed && given!.inner) return;
    if (side.vertical) { inner.w -= amount; if (side.start) inner.x += amount; } else { inner.h -= amount; if (!side.start) inner.y += amount; }
  };
  for (const side of sides.filter((one) => one.vertical)) {
    const { style } = side.axis;
    const widest = side.axis.labels === "none" ? 0 : Math.max(0, ...side.marks.map((mark) => measure(mark.text, style))) * 1.08 + 3;
    side.size = Math.min(widest, outer.w * 0.38);
    side.label = Math.max(1, Math.ceil((row(style) * 0.95) / Math.max(1, (inner.h * 0.85) / side.marks.length)));
    side.step = side.axis.skip && side.cells ? side.axis.skip : side.label;
    reserve(side, Math.max(0, side.size + (side.size ? GAP + 2 : 0) - side.inside * inner.w * 0.9) + titleSize(side));
  }
  if (!sides.some((side) => side.vertical && !side.start)) { if (!(placed && given!.inner)) inner.w -= GAP * 2; }
  if (!(placed && given!.inner) && !sides.some((side) => !side.vertical && !side.start)) { const spare = sides.some((side) => side.vertical) ? row(sides[0]!.axis.style) / 2 : 0; inner.y += spare; inner.h -= spare; }
  for (const side of sides.filter((one) => !one.vertical)) {
    const { style } = side.axis;
    if (side.axis.labels !== "none") {
      const slot = inner.w / Math.max(1, side.cells ? side.marks.length : side.marks.length - 1);
      const widths = side.marks.map((mark) => measure(mark.text, style) * 1.08 + 3);
      const words = side.marks.map((mark) => Math.max(0, ...mark.text.split(/\s+/).map((word) => measure(word, style) * 1.08 + 3)));
      const widest = Math.max(0, ...widths);
      const skipped = side.dated && widest > slot ? Math.ceil(widest / slot) : 1;
      const steps = side.cells ? side.axis.skip ?? (side.marks.length / skipped >= 3 ? skipped : 1) : 1;
      if (style.turn) side.slant = style.turn;
      else if (style.turn === null && side.cells && Math.max(0, ...words) > slot * steps) side.slant = slot * steps >= row(style) * 1.6 ? -45 : -90;
      if (side.slant) {
        const angle = (Math.abs(side.slant) * Math.PI) / 180;
        side.label = Math.min(widest, (outer.h * 0.4) / Math.max(0.3, Math.sin(angle)));
        side.size = side.label * Math.sin(angle) + row(style) * Math.cos(angle);
        side.step = side.axis.skip && side.cells ? side.axis.skip : Math.max(1, Math.ceil((row(style) * 0.9) / slot));
      } else {
        side.step = side.cells ? steps : Math.max(1, Math.ceil(widest / slot));
        side.label = slot * side.step;
        side.size = side.cells ? Math.min(outer.h * 0.35, row(style) * Math.max(1, ...side.marks.map((mark) => lines(mark.text, style, side.label, measure)))) : row(style);
      }
    }
    // The outermost labels reach beyond the plot, but not beyond the chart.
    if (side.axis.labels !== "none" && side.marks.length && !(placed && given!.inner)) {
      const lean = Math.cos((Math.abs(side.slant) * Math.PI) / 180) * side.label;
      const reach = (mark: { at: number; text: string }, before: boolean) => side.slant ? ((side.slant < 0) === side.start) === before ? lean : row(style) / 2
        : Math.min(measure(mark.text, style) * 1.08, side.cells ? side.label : Infinity) / 2;
      for (const [index, mark] of side.marks.entries()) {
        if (index % side.step || index > 3 && index < side.marks.length - 4) continue;
        const x = inner.x + mark.at * inner.w;
        const out = free.x - 3 - (x - reach(mark, true));
        if (out > 0) { inner.x += out; inner.w -= out; }
        const over = inner.x + mark.at * inner.w + reach(mark, false) - (free.x + free.w + 3);
        if (over > 0) inner.w -= over;
      }
    }
    reserve(side, Math.max(0, side.size + (side.size ? GAP : 0) - side.inside * inner.h * 0.9) + titleSize(side));
  }
  inner.w = Math.max(4, inner.w);
  inner.h = Math.max(4, inner.h);
  shape([rectangle(inner)], true, chart.plotArea.fill ?? null, chart.plotArea.line && { ...chart.plotArea.line, color: chart.plotArea.line.color || "868686" });

  const spot = (horizontal: boolean, across: number, up: number): Point => horizontal ? { x: inner.x + up * inner.w, y: inner.y + inner.h - across * inner.h } : { x: inner.x + across * inner.w, y: inner.y + inner.h - up * inner.h };
  for (const { pair, scale, wide, slots } of ready) {
    const across = (values: number[]) => values.filter((at) => at > -1e-6 && at < 1 + 1e-6);
    const upLines = (values: number[]) => across(values.map(scale.at)).map((at) => [spot(pair.horizontal, 0, at), spot(pair.horizontal, 1, at)]);
    const acrossLines = (values: number[]) => across(values).map((at) => [spot(pair.horizontal, at, 0), spot(pair.horizontal, at, 1)]);
    if (pair.up?.minorGrid) shape(upLines(scale.minor), false, null, pair.up.minorGrid);
    if (pair.across?.minorGrid && wide) shape(acrossLines(wide.minor.map(wide.at)), false, null, pair.across.minorGrid);
    if (pair.up?.grid) shape(upLines(scale.ticks), false, null, pair.up.grid);
    if (pair.across?.grid) shape(acrossLines(wide ? wide.ticks.map(wide.at) : slots <= 400 ? Array.from({ length: slots + 1 }, (_, i) => i / slots) : []), false, null, pair.across.grid);
  }

  // Areas first, then bars, then lines.
  const layers = { area: 0, bar: 1, bubble: 2, line: 3, scatter: 3, pie: 4, doughnut: 4, radar: 4 };
  const notes: (() => void)[] = [];
  for (const one of ready) for (const plot of [...one.pair.plots].sort((a, b) => layers[a.kind] - layers[b.kind])) {
    const { pair, scale, wide, stacks, slotOf, place, slots, count, crossing, share } = one;
    const clip = pair.up?.min != null || pair.up?.max != null || pair.across?.min != null || pair.across?.max != null ? inner : undefined;
    const base = scale.at(crossing);
    const note = (series: Series, point: number, amount: number, at: Point, where: { box?: Box; negative?: boolean }) => {
      const label = labelOf(series, point, amount, share ? stacks.get(series) ? (stacks.get(series)![point]!.to - stacks.get(series)![point]!.from) : null : null);
      if (!label) return;
      const { style } = label.labels;
      const w = measure(label.text, style) * 1.08 + 4;
      const h = row(style) * label.text.split("\n").length;
      const place = label.labels.position ?? (where.box ? stacks.has(series) ? "ctr" : "outEnd" : plot.kind === "bubble" ? "ctr" : "r");
      let { x, y } = at;
      if (where.box) {
        const { box } = where;
        const sign = where.negative ? -1 : 1;
        const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
        const reach = pair.horizontal ? box.w / 2 : box.h / 2;
        const half = pair.horizontal ? w / 2 : h / 2;
        const off = place === "outEnd" ? reach + half + 1 : place === "inEnd" ? reach - half - 1 : place === "inBase" ? -reach + half + 1 : 0;
        x = middle.x + (pair.horizontal ? off * sign : 0);
        y = middle.y - (pair.horizontal ? 0 : off * sign);
      } else if (place === "t") y -= h / 2 + 4; else if (place === "b") y += h / 2 + 4; else if (place === "l") x -= w / 2 + 4; else if (place === "r") x += w / 2 + 4;
      if (clip && !within(at, clip)) return;
      notes.push(() => write(label.text, style, { x: x - w / 2, y: y - h / 2, w, h }));
    };

    if (plot.kind === "bar") {
      const stacked = /tacked$/.test(plot.grouping);
      const together = stacked ? 1 : plot.series.length;
      const overlap = clamp(stacked ? 0 : plot.overlap, -100, 100) / 100;
      const thick = 1 / slots / (together - (together - 1) * overlap + plot.gap / 100);
      const room = thick * (together - (together - 1) * overlap);
      plot.series.forEach((series, order) => {
        const looks = new Map<string, { paint: ReturnType<typeof paint>; paths: Point[][] }>();
        for (let point = 0; point < count; point++) {
          const raw = series.values.values[point];
          const slot = slotOf(point);
          if (!isNumber(raw) || Number.isNaN(slot)) continue;
          const stack = stacks.get(series)?.[point];
          const [from, to] = stack ? [stack.from === 0 ? base : scale.at(stack.from), scale.at(stack.to)] : [base, scale.at(raw)];
          const offset = -room / 2 + (stacked ? 0 : order * thick * (1 - overlap));
          const start = place(slot) + (pair.across?.reversed ? -offset - thick : offset);
          const a = spot(pair.horizontal, start, from);
          const b = spot(pair.horizontal, start + thick, to);
          const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
          const own = paint(plot, series, plot.varied || series.points.has(point) ? point : undefined);
          const id = JSON.stringify(own);
          if (!looks.has(id)) looks.set(id, { paint: own, paths: [] });
          looks.get(id)!.paths.push(rectangle(box));
          note(series, point, raw, { x: box.x + box.w / 2, y: box.y + box.h / 2 }, { box, negative: to < from });
        }
        for (const { paint: own, paths } of looks.values()) shape(paths, true, own.fill, own.line, clip);
      });
      continue;
    }

    if (plot.highLow || plot.upDown) {
      const ends = (point: number) => plot.series.map((series) => series.values.values[point]).filter(isNumber);
      const every = Array.from({ length: count }, (_, point) => point).filter((point) => ends(point).length > 1 && !Number.isNaN(slotOf(point)));
      if (plot.highLow) shape(every.map((point) => [spot(false, place(slotOf(point)), scale.at(Math.min(...ends(point)))), spot(false, place(slotOf(point)), scale.at(Math.max(...ends(point))))]), false, null, { ...plot.highLow, color: plot.highLow.color || "404040" }, clip);
      if (plot.upDown) for (const up of [true, false]) {
        const look = up ? plot.upDown.up : plot.upDown.down;
        const half = 1 / slots / (1 + plot.upDown.gap / 100) / 2;
        const boxes = every.filter((point) => { const all = ends(point); return all.at(-1)! >= all[0]! === up; }).map((point) => {
          const all = ends(point);
          const a = spot(false, place(slotOf(point)) - half, scale.at(all[0]!));
          const b = spot(false, place(slotOf(point)) + half, scale.at(all.at(-1)!));
          return rectangle({ x: a.x, y: Math.min(a.y, b.y), w: b.x - a.x, h: Math.max(0.5, Math.abs(a.y - b.y)) });
        });
        const line = look.line === undefined ? { color: "404040", alpha: 1, width: 0.75 } : look.line && { ...look.line, color: look.line.color || "404040" };
        shape(boxes, true, look.fill === undefined ? { color: up ? "FFFFFF" : "404040", alpha: 1 } : look.fill, line, clip);
      }
    }
    const biggest = plot.kind === "bubble" ? Math.max(1e-9, ...plot.series.flatMap((series) => series.sizes?.values.filter(isNumber).map(Math.abs) ?? [])) : 1;
    // Later areas would hide the earlier ones otherwise.
    for (const series of plot.kind === "area" && !stacks.size ? plot.series : plot.kind === "area" ? [...plot.series].reverse() : plot.series) {
      const { fill, line } = paint(plot, series);
      const stack = stacks.get(series);
      const runs: { point: number; across: number; amount: number; x: number; y: number }[][] = [[]];
      for (let point = 0; point < count; point++) {
        const raw = series.values.values[point];
        const across = wide ? acrossOf(series, point) : place(slotOf(point));
        const known = isNumber(raw) || (chart.blanks === "zero" && point < series.values.count) || (plot.kind === "area" && Boolean(stack));
        if (!known || !isNumber(across)) { if (chart.blanks !== "span" && runs.at(-1)!.length) runs.push([]); continue; }
        const amount = stack ? stack[point]!.to : isNumber(raw) ? raw : 0;
        const at = wide ? wide.at(across) : across;
        runs.at(-1)!.push({ point, across: at, amount, ...spot(false, at, scale.at(amount)) });
      }
      const points = runs.flat();
      if (plot.kind === "area") {
        shape(runs.filter((run) => run.length).map((run) => [...run, ...[...run].reverse().map(({ point, across }) => spot(false, across, stack && stack[point]!.from !== 0 ? scale.at(stack[point]!.from) : base))]), true, fill, line, clip);
      } else if (plot.kind === "bubble") {
        const most = (Math.min(inner.w, inner.h) * 0.125 * plot.bubbleScale) / 100;
        for (const at of points) {
          const size = series.sizes?.values[at.point];
          if (isNumber(size) && size > 0) { const own = paint(plot, series, plot.varied ? at.point : undefined); shape([arc(at.x, at.y, Math.max(1, most * Math.sqrt(size / biggest)), 0, Math.PI * 2)], true, own.fill && { ...own.fill, alpha: Math.min(own.fill.alpha, 0.85) }, own.line, clip ?? inner); }
        }
      } else {
        // A point may have a look of its own, which is that of the piece leading to it.
        const special = [...series.points.keys()].some((point) => series.points.get(point)!.look.line !== undefined);
        if (special) for (const run of runs) for (let i = 1; i < run.length; i++) shape([[run[i - 1]!, run[i]!]], false, null, paint(plot, series, run[i]!.point).line, clip);
        else shape(runs.map((run) => series.smooth ? smooth(run) : run), false, null, line, clip);
        drawMarkers(plot, series, points, clip);
      }
      for (const at of points) if (isNumber(series.values.values[at.point])) note(series, at.point, series.values.values[at.point] as number, at, {});
      if (series.trend && points.length > 1) {
        const mean = (key: "across" | "amount") => points.reduce((sum, at) => sum + at[key], 0) / points.length;
        const [mx, my] = [mean("across"), mean("amount")];
        const slope = points.reduce((sum, at) => sum + (at.across - mx) * (at.amount - my), 0) / (points.reduce((sum, at) => sum + (at.across - mx) ** 2, 0) || 1);
        const ends = [points.reduce((a, b) => a.across < b.across ? a : b).across, points.reduce((a, b) => a.across > b.across ? a : b).across];
        shape([ends.map((at) => spot(false, at, scale.at(my + slope * (at - mx))))], false, null, { ...series.trend, color: series.trend.color || line?.color || automatic(series.index) }, clip ?? inner);
      }
    }
  }

  // ---- Axes on top, with their labels
  for (const { pair, scale, sides: own, crossing } of ready) for (const side of own) {
    const { axis, vertical, start } = side;
    const isUp = axis === pair.up;
    const line = isUp ? (axis.crosses === "max") !== Boolean(pair.across?.reversed) ? 1 : 0 : scale.at(crossing);
    const point = (along: number) => isUp ? spot(pair.horizontal, line, along) : spot(pair.horizontal, along, line);
    if (axis.line) {
      shape([[point(0), point(1)]], false, null, axis.line);
      if (axis.ticks !== "none") {
        const at = side.cells ? side.marks.length <= 200 ? Array.from({ length: side.marks.length + 1 }, (_, i) => i / side.marks.length) : [] : side.marks.map((mark) => mark.at);
        const out = axis.ticks === "in" ? 0 : 3;
        const back = axis.ticks === "out" ? 0 : 3;
        const away = start ? 1 : -1;
        shape(at.filter((one) => one > -1e-6 && one < 1 + 1e-6).map((one) => { const { x, y } = point(one); return vertical ? [{ x: x - out * away, y }, { x: x + back * away, y }] : [{ x, y: y + out * away }, { x, y: y - back * away }]; }), false, null, axis.line);
      }
    }
    // Next to the axis, or at the edge of the plot.
    const edge = axis.labels === "nextTo" ? point(0) : { x: start ? inner.x : inner.x + inner.w, y: start ? inner.y + inner.h : inner.y };
    const { style } = axis;
    if (axis.labels !== "none") side.marks.forEach((mark, index) => {
      if (index % side.step || mark.at < -1e-6 || mark.at > 1 + 1e-6) return;
      if (vertical) {
        const h = side.cells ? Math.max(row(style), (inner.h / side.marks.length) * side.step) : row(style);
        write(mark.text, style, { x: start ? edge.x - side.size - GAP - 1 : edge.x + GAP + 1, y: inner.y + inner.h - mark.at * inner.h - h / 2, w: side.size, h }, start ? "right" : "left");
        return;
      }
      const x = inner.x + mark.at * inner.w;
      if (!side.slant) { write(mark.text, style, { x: x - side.label / 2, y: start ? edge.y + GAP : edge.y - GAP - side.size, w: side.label, h: side.size }, "center", start ? "top" : "bottom"); return; }
      const angle = (side.slant * Math.PI) / 180;
      const h = row(style);
      // The end that is nearer to the axis stays at the mark.
      const back = (side.slant < 0) === start ? -1 : 1;
      const w = side.label;
      const centre = { x: x + (back * w * Math.cos(angle)) / 2, y: edge.y + (start ? 1 : -1) * (GAP + (w * Math.abs(Math.sin(angle))) / 2 + (h * Math.cos(angle)) / 2) };
      write(shorten(mark.text, style, w, measure), style, { x: centre.x - w / 2, y: centre.y - h / 2, w, h }, back < 0 ? "right" : "left", "center", side.slant);
    });
    if (axis.title) {
      const { text, style: look, layout } = axis.title;
      const high = row(look) * text.split("\n").length;
      const wide = Math.max(...text.split("\n").map((one) => measure(one, look))) * 1.08 + 6;
      const turn = look.turn ?? (vertical ? -90 : 0);
      const upright = Math.abs(turn) === 90;
      const beyond = Math.max(0, side.size + (side.size ? GAP + 2 : 0) - side.inside * (vertical ? inner.w : inner.h)) + GAP / 2 + (upright === vertical ? high : vertical ? wide : high) / 2;
      const centre = layout?.x !== undefined && layout.y !== undefined ? { x: layout.x * width + (upright ? high : wide) / 2, y: layout.y * height + (upright ? wide : high) / 2 }
        : vertical ? { x: start ? inner.x - beyond : inner.x + inner.w + beyond, y: inner.y + inner.h / 2 } : { x: inner.x + inner.w / 2, y: start ? inner.y + inner.h + beyond : inner.y - beyond };
      write(text, look, { x: centre.x - wide / 2, y: centre.y - high / 2, w: wide, h: high }, "center", "center", turn);
    }
  }
  notes.forEach((draw) => draw());
  return { shapes, texts };
}

const say = (data: Data | null, point: number, locale: string, format: string | null = null): string => {
  const value = data?.values[point];
  return value === undefined ? "" : typeof value === "number" ? formatNumber(value, format ?? data!.format, locale) : value;
};
/** Where a point stands on the lower axis. Without numbers there, points are counted. */
const acrossOf = (series: Series, point: number): number | undefined => {
  if (!series.categories) return point + 1;
  const value = series.categories.values[point];
  return typeof value === "string" ? point + 1 : value;
};

const DAY = 86400000;
const START = Date.UTC(1899, 11, 30);
const monthOf = (day: number) => { const date = new Date(START + day * DAY); return date.getUTCFullYear() * 12 + date.getUTCMonth(); };
/** The same day some months later, or the last one of that month. */
function addMonths(day: number, months: number): number {
  const date = new Date(START + day * DAY);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months + 1, 0)).getUTCDate();
  return (Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, Math.min(date.getUTCDate(), last)) - START) / DAY;
}
