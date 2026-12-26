// A surface over categories and series, seen from the side or from above.
// What lies between two marks of the value axis has one colour.

import { formatNumber } from "./format";
import { say } from "./draw";
import type { Chart, Fill, Line, Plot } from "./read";
import { clamp, GAP, isNumber, makeScale, row, shorten, type Box, type Brush, type Point } from "./shapes";

const MOST = 60;

function measureUp(chart: Chart, plot: Plot, height: number) {
  const up = chart.axes.find((axis) => axis.kind === "value");
  let [low, high] = [Infinity, -Infinity];
  for (const series of plot.series) for (const value of series.values.values) if (isNumber(value)) { low = Math.min(low, value); high = Math.max(high, value); }
  return { up, scale: makeScale(up, low, high, height * 0.6, up?.style.size ?? 10) };
}

export function bandsOf(chart: Chart, plot: Plot, height: number, { automatic, locale }: Brush): { from: number; to: number; name: string; fill: Fill | null; line: Line | null }[] {
  const { up, scale } = measureUp(chart, plot, height);
  const format = up?.format ?? plot.series[0]?.values.format ?? null;
  return scale.ticks.slice(0, -1).map((from, index) => {
    const to = scale.ticks[index + 1]!;
    const look = plot.surface!.bands.get(index);
    const fill = look?.fill === undefined ? { color: automatic(index), alpha: 1 } : look.fill;
    return { from, to, name: `${formatNumber(from, format, locale)}-${formatNumber(to, format, locale)}`, fill, line: look?.line ? { ...look.line, color: look.line.color || automatic(index) } : null };
  });
}

interface Spot { x: number; y: number; z: number }
/** The part of a triangle whose height lies between two values. */
function slice(corners: Spot[], from: number, to: number): Spot[] {
  const cut = (points: Spot[], edge: number, sign: 1 | -1) => points.flatMap((b, i) => {
    const a = points.at(i - 1)!;
    const [inA, inB] = [(a.y - edge) * sign >= 0, (b.y - edge) * sign >= 0];
    const part = (edge - a.y) / (b.y - a.y);
    return [...(inA !== inB ? [{ x: a.x + (b.x - a.x) * part, y: edge, z: a.z + (b.z - a.z) * part }] : []), ...(inB ? [b] : [])];
  });
  return cut(cut(corners, from, 1), to, -1);
}

export function drawSurface(chart: Chart, plot: Plot, area: Box, height: number, brush: Brush) {
  const { shape, write, measure, locale } = brush;
  const { depth, tilt, turn, wireframe } = plot.surface!;
  const { up, scale } = measureUp(chart, plot, height);
  const bands = bandsOf(chart, plot, height, brush);
  const across = chart.axes.find((axis) => axis.kind !== "value");
  const names = plot.series.find((series) => series.categories)?.categories ?? null;
  const count = Math.max(2, ...plot.series.map((series) => series.values.count));
  const rows = Math.max(2, plot.series.length);
  const thin = (length: number) => { const step = Math.max(1, Math.ceil((length - 1) / MOST)); const at = Array.from({ length: Math.floor((length - 1) / step) + 1 }, (_, i) => i * step); if (at.at(-1) !== length - 1) at.push(length - 1); return at; };
  const [columns, lanes] = [thin(count), thin(rows)];

  const [lean, spin] = [(clamp(tilt, -90, 90) * Math.PI) / 180, (turn * Math.PI) / 180];
  const above = Math.cos(lean) < 0.05;
  const deep = above ? 1 : clamp((rows - 1) / (count - 1), 0.5, 1.4);
  // From places in the chart, each from -1 to 1, to places on paper that still have to be fitted.
  const project = ({ x, y, z }: Spot) => {
    const back = z * deep * Math.cos(spin) - x * Math.sin(spin);
    return { x: x * Math.cos(spin) + z * deep * Math.sin(spin), y: -(y * Math.cos(lean) + back * Math.sin(lean)), back };
  };
  const corners = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => project({ x, y, z }))));
  const [left, right] = [Math.min(...corners.map(({ x }) => x)), Math.max(...corners.map(({ x }) => x))];
  const [top, bottom] = [Math.min(...corners.map(({ y }) => y)), Math.max(...corners.map(({ y }) => y))];
  const far = { x: Math.sin(spin) >= 0 ? -1 : 1, z: Math.cos(spin) >= 0 ? 1 : -1 };

  const upNames = scale.ticks.map((tick) => formatNumber(tick, up?.format ?? plot.series[0]?.values.format ?? null, locale));
  const widest = (texts: string[], style = up?.style) => style ? Math.max(0, ...texts.map((text) => measure(text, style))) * 1.08 + 4 : 0;
  const lane = depth && !depth.hidden && depth.labels !== "none" ? depth : null;
  const column = across && !across.hidden && across.labels !== "none" ? across : null;
  const showUp = up && !up.hidden && !above && up.labels !== "none";
  const before = showUp ? Math.min(area.w * 0.25, widest(upNames)) + GAP : GAP;
  const after = lane ? Math.min(area.w * 0.3, widest(plot.series.map((series) => series.name), lane.style)) + GAP : GAP;
  const below = column ? row(column.style) + GAP : GAP;
  const inner = { x: area.x + before, y: area.y + GAP, w: Math.max(4, area.w - before - after), h: Math.max(4, area.h - below - GAP) };
  const onPaper = (spot: Spot): Point => { const { x, y } = project(spot); return { x: inner.x + ((x - left) / (right - left)) * inner.w, y: inner.y + ((y - top) / (bottom - top)) * inner.h }; };
  const X = (at: number) => { const x = (at / (count - 1)) * 2 - 1; return across?.reversed ? -x : x; };
  const Z = (at: number) => { const z = (at / (rows - 1)) * 2 - 1; return depth?.reversed ? -z : z; };
  const Y = (value: number) => clamp(scale.at(value), 0, 1) * 2 - 1;

  // ---- Walls and floor behind the surface
  const wall: Line = up?.grid ?? { color: "D9D9D9", alpha: 1, width: 0.75 };
  if (!above) {
    const box = (spots: Spot[]) => shape([spots.map(onPaper)], true, null, wall);
    box([{ x: -1, y: -1, z: -1 }, { x: 1, y: -1, z: -1 }, { x: 1, y: -1, z: 1 }, { x: -1, y: -1, z: 1 }]);
    if (up?.grid) shape(scale.ticks.map((tick) => [{ x: far.x, y: Y(tick), z: -far.z }, { x: far.x, y: Y(tick), z: far.z }, { x: -far.x, y: Y(tick), z: far.z }].map(onPaper)), false, null, up.grid);
  }

  // ---- The surface, from the back to the front
  // A single series is as deep as it is wide.
  const value = (lane: number, column: number) => { const raw = plot.series[Math.min(lane, plot.series.length - 1)]!.values.values[column]; return isNumber(raw) ? raw : chart.blanks === "zero" ? 0 : null; };
  const cells: { back: number; corners: Spot[] }[] = [];
  for (let i = 1; i < lanes.length; i++) for (let j = 1; j < columns.length; j++) {
    const around = [[lanes[i - 1]!, columns[j - 1]!], [lanes[i - 1]!, columns[j]!], [lanes[i]!, columns[j]!], [lanes[i]!, columns[j - 1]!]] as const;
    const spots = around.map(([z, x]) => ({ x: X(x), y: value(z, x), z: Z(z) }));
    if (spots.some(({ y }) => y === null)) continue;
    const corners = spots as Spot[];
    cells.push({ corners, back: corners.reduce((sum, { x, z }) => sum + project({ x, y: 0, z }).back, 0) });
  }
  cells.sort((a, b) => b.back - a.back);
  const paper = (spots: Spot[]) => spots.map(({ x, y, z }) => onPaper({ x, y: Y(y), z }));
  const pieces = ({ corners }: { corners: Spot[] }, band: { from: number; to: number }) => {
    const middle = { x: 0, y: 0, z: 0 };
    for (const { x, y, z } of corners) { middle.x += x / 4; middle.y += y / 4; middle.z += z / 4; }
    return corners.map((corner, i) => slice([corner, corners[(i + 1) % 4]!, middle], band.from, band.to)).filter((piece) => piece.length > 2).map(paper);
  };
  if (above && !wireframe) {
    for (const band of bands) shape(cells.flatMap((cell) => pieces(cell, band)), true, band.fill, band.line ?? (band.fill && { ...band.fill, width: 0.35 }));
  } else for (const cell of cells) {
    if (!wireframe) for (const band of bands) shape(pieces(cell, band), true, band.fill, band.fill && { ...band.fill, width: 0.35 });
    const edge = bands.find((band) => cell.corners[0]!.y <= band.to) ?? bands.at(-1);
    shape([paper(cell.corners)], true, null, wireframe ? { color: edge?.fill?.color ?? "404040", alpha: 1, width: 1 } : { color: "404040", alpha: 0.45, width: 0.35 });
  }

  // ---- Labels
  if (above) shape([[{ x: -1, y: -1, z: -1 }, { x: 1, y: -1, z: -1 }, { x: 1, y: -1, z: 1 }, { x: -1, y: -1, z: 1 }].map(onPaper)], true, null, wall);
  if (showUp) scale.ticks.forEach((tick, index) => {
    const at = onPaper({ x: far.x, y: Y(tick), z: -far.z });
    write(upNames[index]!, up!.style, { x: at.x - before, y: at.y - row(up!.style) / 2, w: before - GAP, h: row(up!.style) }, "right");
  });
  if (column) {
    const texts = Array.from({ length: count }, (_, at) => say(names, at, locale, column.format) || `${at + 1}`);
    const slot = inner.w * ((2 * Math.abs(Math.cos(spin))) / (right - left)) / (count - 1);
    const step = Math.max(1, Math.ceil(widest(texts, column.style) / Math.max(1, slot)));
    texts.forEach((text, index) => {
      if (index % step) return;
      const at = onPaper({ x: X(index), y: -1, z: -far.z });
      const w = Math.min(slot * step, area.w);
      write(shorten(text, column.style, w, measure), column.style, { x: at.x - w / 2, y: at.y + GAP / 2, w, h: row(column.style) }, "center", "top");
    });
  }
  if (lane) {
    const long = Math.abs(onPaper({ x: -far.x, y: -1, z: 1 }).y - onPaper({ x: -far.x, y: -1, z: -1 }).y) / (rows - 1);
    const step = Math.max(1, Math.ceil((row(lane.style) * 0.9) / Math.max(0.5, long)));
    plot.series.forEach((series, index) => {
      if (index % step) return;
      const at = onPaper({ x: -far.x, y: -1, z: Z(index) });
      write(shorten(series.name || `${index + 1}`, lane.style, after - GAP, measure), lane.style, { x: at.x + GAP, y: at.y - row(lane.style) / 2, w: after - GAP, h: row(lane.style) }, "left");
    });
  }
}
