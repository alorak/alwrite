// Columns (w:cols, ECMA-376 17.6.4) and the border around the page (w:pgBorders,
// 17.6.10). The editor draws both but offers no way to change them.

import type { DocxEditorInstance } from "@docx-editor.dev/core/editor";

type Surface = NonNullable<DocxEditorInstance["surface"]>;
type Values = Record<string, string | number>;
/** An element of w:sectPr as it is to be, or null to take it away. */
export type SectionPart = { values: Values; children?: [name: string, values: Values][] } | null;

/** Our own addition to the command, see scripts/patch-editor.mjs. */
export const setSection = (surface: Surface, parts: Record<string, SectionPart>, paragraph?: string) =>
  surface.setSectionProperties({ section: parts, ...(paragraph && { anchorParagraphId: paragraph }) } as Parameters<Surface["setSectionProperties"]>[0]);

const here = (surface: Surface) => surface.state().selection.head.paragraphId;

export interface Columns { count: number; line: boolean }
export function columnsAt(surface: Surface): Columns {
  const { count, separator } = surface.sectionPropertiesAt(here(surface)).columns;
  return { count, line: Boolean(separator) };
}

/** For the section with the caret, as in Word. Columns of different widths become equal. */
export function setColumns(surface: Surface, { count, line }: Columns): boolean {
  const anchor = surface.sectionAnchorParagraphAt(here(surface));
  if (anchor.kind !== "anchor" && anchor.kind !== "whole-document") return false;
  const { gapTwips } = surface.sectionPropertiesAt(here(surface)).columns;
  const values: Values = { ...(count > 1 && { num: count }), ...(line && count > 1 && { sep: 1 }), space: gapTwips || 708 };
  return setSection(surface, { cols: { values } }, anchor.kind === "anchor" ? anchor.paragraphId : undefined);
}

export type PageBorder = "none" | "thin" | "thick" | "double" | "dashed";
/** The size is in eighths of a point. */
const BORDERS: Record<Exclude<PageBorder, "none">, { val: string; sz: number }> = {
  thin: { val: "single", sz: 4 }, thick: { val: "single", sz: 18 }, double: { val: "double", sz: 4 }, dashed: { val: "dashed", sz: 8 },
};
export const PAGE_BORDERS: PageBorder[] = ["none", ...Object.keys(BORDERS) as Exclude<PageBorder, "none">[]];

/** Null when the page has a border that is none of ours. */
export function pageBorderAt(surface: Surface): PageBorder | null {
  const borders = surface.sectionPropertiesAt(here(surface)).pageBorders;
  if (!borders) return "none";
  const { top, left, bottom, right } = borders;
  if (!top || [left, bottom, right].some((edge) => edge?.val !== top.val)) return null;
  if (top.val === "single") return top.widthPt > 1 ? "thick" : "thin";
  return top.val === "double" || top.val === "dashed" ? top.val : null;
}

/** Around every page of the document, 24 points from its edge, as Word does it. */
export function setPageBorder(surface: Surface, border: PageBorder): boolean {
  return setSection(surface, {
    pgBorders: border === "none" ? null : {
      values: { offsetFrom: "page" }, children: ["top", "left", "bottom", "right"].map((side) => [side, { ...BORDERS[border], space: 24, color: "auto" }]),
    },
  });
}
