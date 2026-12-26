import { readOoxmlPart } from "@docx-editor.dev/core/store";
import { describe, expect, it } from "vitest";
import { drawChart } from "../src/charts/draw";
import { formatNumber } from "../src/charts/format";
import { readChart, type Element } from "../src/charts/read";

const NS = 'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const cache = (values: (string | number | null)[], kind: "str" | "num") => `<c:${kind}Ref><c:${kind}Cache><c:ptCount val="${values.length}"/>${values.map((value, index) => value === null ? "" : `<c:pt idx="${index}"><c:v>${value}</c:v></c:pt>`).join("")}</c:${kind}Cache></c:${kind}Ref>`;
const series = (index: number, name: string, values: (number | null)[], more = "") => `<c:ser><c:idx val="${index}"/><c:order val="${index}"/><c:tx>${cache([name], "str")}</c:tx>${more}<c:cat>${cache(values.map((_, at) => `Q${at + 1}`), "str")}</c:cat><c:val>${cache(values, "num")}</c:val></c:ser>`;
const AXES = `<c:catAx><c:axId val="1"/><c:scaling/><c:delete val="0"/><c:axPos val="b"/><c:tickLblPos val="nextTo"/><c:crossAx val="2"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling/><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/><c:tickLblPos val="nextTo"/><c:crossAx val="1"/></c:valAx>`;
const IDS = '<c:axId val="1"/><c:axId val="2"/>';
const SCHEME: Record<string, string> = { accent1: "111111", accent2: "222222", accent3: "333333" };

function draw(plot: string, more = "", axes = AXES) {
  const read = readOoxmlPart(`<c:chartSpace ${NS}><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/>${plot}${axes}</c:plotArea>${more}</c:chart></c:chartSpace>`, { name: "/word/charts/chart1.xml", contentType: "application/xml" });
  if (!read.ok) throw new Error("unreadable");
  const scheme = (name: string) => SCHEME[name] ?? null;
  const chart = readChart(read.part.root as Element, scheme as never, "Calibri");
  return chart && { chart, ...drawChart(chart, 300, 200, { scheme, locale: "en-US", measure: (text, style) => text.length * style.size * 0.5 }) };
}
const height = (path: { y: number }[]) => Math.max(...path.map(({ y }) => y)) - Math.min(...path.map(({ y }) => y));

describe("charts", () => {
  it("draws columns as high as their values", () => {
    const { shapes, texts } = draw(`<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>${series(0, "One", [10, 20])}${series(1, "Two", [40, 5])}${IDS}</c:barChart>`)!;
    const [one, two] = ["111111", "222222"].map((color) => shapes.find((shape) => shape.fill?.color === color)!.paths);
    expect(one).toHaveLength(2);
    expect(height(one![1]!) / height(one![0]!)).toBeCloseTo(2);
    expect(height(two![0]!) / height(one![0]!)).toBeCloseTo(4);
    expect(texts.map(({ text }) => text)).toEqual(expect.arrayContaining(["Q1", "Q2", "0", "50"]));
    expect(shapes.flatMap(({ paths }) => paths.flat()).every(({ x, y }) => x >= 0 && x <= 300 && y >= 0 && y <= 200)).toBe(true);
  });

  it("puts stacked values on top of each other", () => {
    const { shapes, texts } = draw(`<c:barChart><c:barDir val="col"/><c:grouping val="percentStacked"/>${series(0, "One", [1, 3])}${series(1, "Two", [3, 1])}<c:overlap val="100"/>${IDS}</c:barChart>`)!;
    const [one, two] = ["111111", "222222"].map((color) => shapes.find((shape) => shape.fill?.color === color)!.paths);
    expect(Math.min(...one![0]!.map(({ y }) => y))).toBeCloseTo(Math.max(...two![0]!.map(({ y }) => y)));
    expect(height(two![0]!) / height(one![0]!)).toBeCloseTo(3);
    expect(texts.some(({ text }) => text === "100%")).toBe(true);
  });

  it("leaves a gap in a line where a value is missing", () => {
    const { shapes } = draw(`<c:lineChart><c:grouping val="standard"/>${series(0, "One", [1, 2, null, 4, 5])}${IDS}</c:lineChart>`)!;
    expect(shapes.find((shape) => shape.line?.color === "111111")!.paths.map((path) => path.length)).toEqual([2, 2]);
  });

  it("draws nothing beyond an axis with limits", () => {
    const axes = AXES.replace('<c:axId val="2"/><c:scaling/>', '<c:axId val="2"/><c:scaling><c:max val="3"/><c:min val="2"/></c:scaling>');
    const inside = (kind: string, more = "") => {
      const { shapes } = draw(`<c:${kind}>${more}${series(0, "One", [2.5, 9, 2.5, -4, 2.5])}<c:marker val="1"/>${IDS}</c:${kind}>`, "", axes)!;
      const grid = shapes.find((shape) => !shape.closed)!.paths.flat().map(({ y }) => y);
      return { drawn: shapes.filter((shape) => (shape.fill ?? shape.line)!.color === "111111"), top: Math.min(...grid), low: Math.max(...grid) };
    };
    const line = inside("lineChart");
    expect(line.drawn).toHaveLength(4); // the line and the three points in sight
    expect(line.drawn[0]!.paths).toHaveLength(3);
    for (const { drawn, top, low } of [{ ...line, drawn: line.drawn.slice(0, 1) }, inside("areaChart"), inside("barChart", '<c:barDir val="col"/>')]) for (const { y } of drawn.flatMap(({ paths }) => paths.flat())) {
      expect(y).toBeGreaterThanOrEqual(top - 0.01);
      expect(y).toBeLessThanOrEqual(low + 0.01);
    }
  });

  it("cuts a pie into shares and names them", () => {
    const { shapes, texts } = draw(`<c:pieChart><c:varyColors val="1"/>${series(0, "One", [1, 3])}<c:dLbls><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="1"/></c:dLbls></c:pieChart>`, '<c:legend><c:legendPos val="r"/></c:legend>', "")!;
    expect(shapes.filter((shape) => shape.fill?.color === "111111").length).toBeGreaterThan(0);
    expect(texts.map(({ text }) => text)).toEqual(expect.arrayContaining(["25%", "75%", "Q1", "Q2"]));
  });

  it("does not stumble over empty charts, and leaves unknown kinds alone", () => {
    // Without stored values there is nothing to draw, and an empty frame would hide that.
    expect(draw(`<c:barChart><c:barDir val="col"/>${series(0, "One", [])}${IDS}</c:barChart>`)).toBeNull();
    expect(draw(`<c:pieChart>${series(0, "One", [0, 0])}</c:pieChart>`, "", "")).not.toBeNull();
    for (const kind of ["radarChart", "areaChart", "scatterChart", "bubbleChart", "stockChart"]) expect(() => draw(`<c:${kind}>${series(0, "One", [null, null])}${IDS}</c:${kind}>`)).not.toThrow();
    expect(draw(`<c:surfaceChart>${series(0, "One", [1])}${IDS}</c:surfaceChart>`)).toBeNull();
  });
});

describe("number formats", () => {
  it.each([
    [0.256, "0.0%", "en-US", "25.6%"], [1234567.891, "#,##0.00", "en-US", "1,234,567.89"], [1234.5, "#,##0.0", "tr-TR", "1.234,5"], [1500000, '0.0,,"M"', "en-US", "1.5M"],
    [-12, "0;(0)", "en-US", "(12)"], [12, '0 "TL"', "tr-TR", "12 TL"], [3.14159265358979, "General", "en-US", "3.141592654"], [0.1 + 0.2, null, "en-US", "0.3"],
    [45292, "dd.mm.yyyy", "tr-TR", "01.01.2024"], [45292.5, "h:mm", "en-US", "12:00"], [45292, "mmm yy", "en-US", "Jan 24"], [5, "[Red]0", "en-US", "5"], [7, "[$€-407]0", "en-US", "€7"],
  ])("writes %s as %s", (value, code, locale, shown) => expect(formatNumber(value, code, locale)).toBe(shown));
});
