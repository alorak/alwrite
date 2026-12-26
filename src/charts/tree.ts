// Charts of a whole and its parts: nested tiles, or rings around each other.

import { formatNumber } from "./format";
import type { Branch, Line, Plot, TextStyle } from "./read";
import { arc, lines, rectangle, row, shorten, type Box, type Brush } from "./shapes";

const EDGE: Line = { color: "FFFFFF", alpha: 1, width: 1 };

/** Tiles as close to squares as they get, the biggest first (Bruls, Huizing and van Wijk). */
export function tiles(parts: Branch[], area: Box): Box[] {
  const total = parts.reduce((sum, { size }) => sum + size, 0);
  const free = { ...area };
  const out: Box[] = [];
  const sizes = parts.map(({ size }) => (size / total) * area.w * area.h);
  for (let from = 0; from < sizes.length;) {
    const side = Math.max(1e-6, Math.min(free.w, free.h));
    const worst = (line: number[]) => { const sum = line.reduce((a, b) => a + b, 0); return Math.max((side * side * Math.max(...line)) / (sum * sum), (sum * sum) / (side * side * Math.min(...line))); };
    let to = from + 1;
    while (to < sizes.length && worst(sizes.slice(from, to + 1)) <= worst(sizes.slice(from, to))) to++;
    const line = sizes.slice(from, to);
    const thick = line.reduce((a, b) => a + b, 0) / side;
    let along = 0;
    const upright = free.w >= free.h;
    for (const size of line) {
      const long = size / thick;
      out.push(upright ? { x: free.x, y: free.y + along, w: thick, h: long } : { x: free.x + along, y: free.y, w: long, h: thick });
      along += long;
    }
    if (upright) { free.x += thick; free.w -= thick; } else { free.y += thick; free.h -= thick; }
    from = to;
  }
  return out;
}

export function drawTree(plot: Plot, area: Box, { shape, write, automatic, measure, locale }: Brush) {
  const series = plot.series[0]!;
  const labels = series.labels;
  const style: TextStyle | undefined = labels?.style;
  const nameOf = (branch: Branch) => !labels || !branch.name && !labels.value ? "" : [labels.series && series.name, labels.category && branch.name, labels.value && formatNumber(branch.size, labels.format ?? series.values.format, locale)].filter(Boolean).join(labels.separator);
  const colorOf = (branch: Branch, top: number) => {
    const own = branch.parts.length ? undefined : series.points.get(branch.point)?.look.fill;
    return own === undefined ? { color: automatic(top), alpha: 1 } : own;
  };
  const { parts, names } = plot.tree!;

  if (plot.kind === "treemap") {
    const leaf = (branch: Branch, box: Box, top: number, skip: number) => {
      shape([rectangle(box)], true, colorOf(branch, top), EDGE);
      const text = nameOf(branch);
      if (style && text && box.h - skip > row(style) && box.w > style.size * 1.6) write(shorten(text, style, box.w - 6, measure), style, { x: box.x + 3, y: box.y + 2 + skip, w: box.w - 4, h: row(style) }, "left", "top");
    };
    const place = (branches: Branch[], box: Box, top: number | null, skip: { x: number; y: number; h: number } | null) => {
      tiles(branches, box).forEach((tile, index) => {
        const branch = branches[index]!;
        const color = top ?? branch.tint;
        if (!branch.parts.length) { leaf(branch, tile, color, skip && tile.x < skip.x && tile.y < skip.y ? skip.h : 0); return; }
        // Only the first level gets a name of its own next to those of the tiles.
        const own = style && top === null && names !== "none" ? { ...style, size: names === "banner" ? style.size : style.size * 1.35 } : null;
        const high = own && tile.h > row(own) * 2 && tile.w > own.size * 2 ? row(own) + 2 : 0;
        if (high && names === "banner") shape([rectangle({ ...tile, h: high })], true, { color: automatic(color), alpha: 1 }, EDGE);
        place(branch.parts, names === "banner" && high ? { ...tile, y: tile.y + high, h: tile.h - high } : tile, color, high && names === "overlapping" ? { x: tile.x + Math.min(tile.w, measure(branch.name, own!) + 6), y: tile.y + high, h: high } : skip);
        if (high) write(shorten(branch.name, own!, tile.w - 6, measure), own!, { x: tile.x + 3, y: tile.y + 1, w: tile.w - 4, h: high }, "left", "center");
        if (top === null) shape([rectangle(tile)], true, null, { ...EDGE, width: 2 });
      });
    };
    place(parts, area, null, null);
    return;
  }

  const depth = (branches: Branch[]): number => branches.length ? 1 + Math.max(...branches.map((branch) => depth(branch.parts))) : 0;
  const ring = Math.min(area.w, area.h) / 2 / (depth(parts) + 1);
  const centre = { x: area.x + area.w / 2, y: area.y + area.h / 2 };
  const around = (branches: Branch[], from: number, to: number, level: number, top: number | null) => {
    const total = branches.reduce((sum, { size }) => sum + size, 0);
    let angle = from;
    branches.forEach((branch) => {
      const next = angle + ((to - from) * branch.size) / total;
      const color = top ?? branch.tint;
      const [near, far] = [ring * level, ring * (level + 1)];
      // What has no name leaves its place in the ring empty.
      if (branch.name) shape([[...arc(centre.x, centre.y, far, angle, next), ...arc(centre.x, centre.y, near, next, angle)]], true, colorOf(branch, color), EDGE);
      const text = branch.name && nameOf(branch);
      if (style && text) {
        // Read from the middle outwards on the right, and the other way round on the left.
        const middle = (angle + next) / 2;
        const reach = (near + far) / 2;
        const wide = (next - angle) * reach;
        // As in Word, what does not fit is left out.
        const single = measure(text, style) <= ring * 1.15;
        const whole = single || text.split(/\s+/).every((word) => measure(word, style) <= ring * 1.15);
        const h = (single ? 1 : lines(text, style, ring * 1.15, measure)) * row(style);
        const w = single ? measure(text, style) * 1.1 + 2 : ring * 1.25;
        const degrees = (middle * 180) / Math.PI;
        if (whole && h * 0.7 <= wide) write(text, style, { x: centre.x + reach * Math.sin(middle) - w / 2, y: centre.y - reach * Math.cos(middle) - h / 2, w, h }, "center", "center", degrees <= 180 ? degrees - 90 : degrees - 270);
      }
      if (branch.parts.length) around(branch.parts, angle, next, level + 1, color);
      angle = next;
    });
  };
  around(parts, 0, Math.PI * 2, 1, null);
}
