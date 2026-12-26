// The shapes charts are made of, and how they are measured. All sizes are in points.

import type { Axis, Fill, Line, TextStyle } from "./read";

export interface Point { x: number; y: number }
export interface Shape { paths: Point[][]; closed: boolean; fill: Fill | null; line: Line | null }
export interface Box { x: number; y: number; w: number; h: number }
export interface Text extends Box { text: string; style: TextStyle; align: "left" | "center" | "right"; anchor: "top" | "center" | "bottom"; turn: number }
/** What draws. Shapes with neither fill nor line and empty texts are left out. */
export interface Brush {
  shape: (paths: Point[][], closed: boolean, fill: Fill | null | undefined, line: Line | null | undefined, clip?: Box) => void;
  write: (text: string, style: TextStyle, box: Box, align?: Text["align"], anchor?: Text["anchor"], turn?: number) => void;
  automatic: (index: number) => string; measure: (text: string, style: TextStyle) => number; locale: string;
}
export interface Room { scheme: (name: string) => string | null; locale: string; measure: (text: string, style: TextStyle) => number }

export const PAD = 7;
export const GAP = 4;
export const row = (style: TextStyle) => style.size * 1.25;
export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
export const within = (at: Point, box: Box) => at.x >= box.x - 1 && at.x <= box.x + box.w + 1 && at.y >= box.y - 1 && at.y <= box.y + box.h + 1;
export const tidy = (value: number) => Number(value.toPrecision(12));
export const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

export interface Scale { min: number; max: number; ticks: number[]; minor: number[]; at: (value: number) => number }

export function makeScale(axis: Axis | undefined, low: number, high: number, length: number, size: number, exact = false): Scale {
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
export function lines(text: string, style: TextStyle, width: number, measure: Room["measure"]): number {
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
export function shorten(text: string, style: TextStyle, width: number, measure: Room["measure"]): string {
  if (measure(text, style) <= width) return text;
  let end = text.length;
  while (end > 1 && measure(`${text.slice(0, end)}…`, style) > width) end--;
  return `${text.slice(0, end).trimEnd()}…`;
}

export const arc = (cx: number, cy: number, radius: number, from: number, to: number): Point[] => {
  const steps = Math.max(2, Math.ceil(Math.abs(to - from) / (Math.PI / 60)));
  return Array.from({ length: steps + 1 }, (_, i) => { const angle = from + ((to - from) * i) / steps; return { x: cx + radius * Math.sin(angle), y: cy - radius * Math.cos(angle) }; });
};
export const rectangle = ({ x, y, w, h }: Box): Point[] => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];

export function smooth(points: Point[]): Point[] {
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

export const SYMBOLS = ["diamond", "square", "triangle", "x", "star", "circle", "plus", "dot", "dash"];
export function symbol(name: string, { x, y }: Point, size: number): { paths: Point[][]; closed: boolean } {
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
export function cutLine(path: Point[], box: Box): Point[][] {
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
export function cutArea(path: Point[], box: Box): Point[] {
  const sides: ["x" | "y", number, 1 | -1][] = [["x", box.x, 1], ["x", box.x + box.w, -1], ["y", box.y, 1], ["y", box.y + box.h, -1]];
  return sides.reduce((points, [axis, edge, sign]) => points.flatMap((b, i) => {
    const a = points.at(i - 1)!;
    const [inA, inB] = [(a[axis] - edge) * sign >= 0, (b[axis] - edge) * sign >= 0];
    const part = (edge - a[axis]) / (b[axis] - a[axis]);
    return [...(inA !== inB ? [{ x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part }] : []), ...(inB ? [b] : [])];
  }), path);
}
