// Comments and tracked changes. The editor keeps them in the file, but shows
// them only when it is told who collects them.

import type { EditorSnapshot } from "@docx-editor.dev/core/contracts/editor";
import type { EditorModule } from "@docx-editor.dev/core/contracts/modules";
import { collectReviewItems, findNode, revisionItemsOf } from "@docx-editor.dev/core/store";
import { useDocxEditor, useEditorState } from "@docx-editor.dev/react";
import { useEffect, useState } from "react";
import { child, children, isElement, type Child, type Element } from "./charts/read";

type Collect = NonNullable<EditorModule["review"]>["collectReviewItems"];
type Input = Parameters<Collect>[0];
type Part = Input["storyPart"];

const MARK = /^(ins|del|move(From|To).*|\w+Change|cell(Ins|Del|Merge)|comment(Range|Reference).*|customXml(Ins|Del|Move).*)$/;
const known = new WeakMap<Element, readonly Element[]>();

/** The paragraphs that hold a comment or a change, and marks between paragraphs. */
export function marked(element: Element): readonly Element[] {
  const before = known.get(element);
  if (before) return before;
  const inside = children(element);
  let found: readonly Element[];
  if (MARK.test(element.localName)) found = [element];
  else if (element.localName === "p") found = inside.some((one) => marked(one).length) ? [element] : [];
  else {
    const all = new Set<Element>();
    inside.forEach((one, index) => {
      const marks = marked(one);
      if (!marks.length) return;
      marks.forEach((mark) => all.add(mark));
      // A deleted paragraph mark reaches into the next paragraph.
      const next = inside[index + 1];
      if (next && children(child(one, "pPr", "rPr")).some((mark) => MARK.test(mark.localName))) all.add(next);
    });
    found = [...all];
  }
  known.set(element, found);
  return found;
}

const lean = new WeakMap<Element, Element>();

/** Without what is there for older programs only: text boxes are stored twice, and so are the changes in them. */
function withoutFallback(element: Element): Element {
  const before = lean.get(element);
  if (before) return before;
  let same = true;
  const inside = (element.children as readonly Child[]).flatMap((one) => {
    const left = !isElement(one) ? one : one.localName === "Fallback" && children(element, "Choice").length ? null : withoutFallback(one);
    if (left !== one) same = false;
    return left ? [left] : [];
  });
  const result = same ? element : { ...element, children: inside } as unknown as Element;
  lean.set(element, result);
  return result;
}
const leanPart = (part: Part): Part => ({ ...part, root: withoutFallback(part.root as Element) as Part["root"] });

const signature = (input: Input): unknown[] => [input.commentsPart?.root, input.commentsExtendedPart?.root, input.stylesPart?.root, ...[input.storyPart, ...input.furnitureParts ?? []].flatMap((part) => [part.name, ...marked(part.root as Element)])];
const recent: { of: unknown[]; items: ReturnType<Collect> }[] = [];

/**
 * The editor asks after every key, and going through a long document each time makes typing slow.
 * Whatever an edit leaves alone stays the same object, so mostly the last answer still holds.
 */
export const collect: Collect = (given) => {
  const input: Input = { ...given, storyPart: leanPart(given.storyPart), furnitureParts: given.furnitureParts?.map(leanPart) };
  const of = signature(input);
  const last = recent.find((one) => one.of.length === of.length && one.of.every((part, index) => part === of[index]));
  if (last) return last.items;
  const items = collectReviewItems(input);
  recent.unshift({ of, items });
  recent.length = Math.min(recent.length, 4);
  return items;
};

export const MODULES: readonly EditorModule[] = [{
  id: "alwrite-review",
  review: {
    displayModes: ["all-markup", "proposed"],
    collectReviewItems: collect,
    revisionItemsOfParagraph: (part, paragraph) => {
      const element = findNode(part, paragraph);
      if (!element || !marked(element as Element).length) return [];
      return revisionItemsOf(leanPart(part)).filter((item) => item.ranges.length > 0 && item.ranges.every(({ start, end }) => start.paragraphId === paragraph && end.paragraphId === paragraph));
    },
  },
}];

/** With the changes, or as the text reads once all of them are accepted. */
export const displayMode = (changes: boolean) => changes ? "all-markup" as const : "proposed" as const;

type Placement = ReturnType<NonNullable<ReturnType<typeof useDocxEditor>>["getReviewItems"]>[number];
export type Comment = Extract<Placement, { kind: "comment" }>;
export type Change = Extract<Placement, { kind: "revision" }>;
export interface Remark { item: Comment | Change; replies: Comment[] }

/** Comments with their answers, and changes, in the order of the text. */
export function threads(items: readonly Placement[]): Remark[] {
  const comments = new Map(items.filter((item): item is Comment => item.kind === "comment").map((item) => [item.id, item]));
  const answers = new Set([...comments.values()].filter((item) => (item.parentId && comments.has(item.parentId)) || item.parentRevisionId).map((item) => item.id));
  // An answer may have answers of its own; they all stand below the first comment.
  const below = (ids: readonly string[], seen: Set<string>): Comment[] => ids.flatMap((id) => {
    const answer = comments.get(id);
    if (!answer || seen.has(id)) return [];
    seen.add(id);
    return [answer, ...below(answer.replyIds, seen)];
  });
  return items.flatMap((item) => item.kind === "custom" || (item.kind === "comment" && answers.has(item.id)) ? [] : [{ item, replies: below(item.replyIds, new Set([item.id])) }]);
}

const selectReviewed = (snapshot: EditorSnapshot) => Boolean(snapshot.hasReviewContent);
const NONE: Remark[] = [];

export function useRemarks(): Remark[] {
  const editor = useDocxEditor();
  const any = useEditorState(selectReviewed);
  const [remarks, setRemarks] = useState(NONE);
  useEffect(() => {
    if (!editor || !any) { setRemarks(NONE); return; }
    let timer = 0;
    const read = () => setRemarks(threads(editor.getReviewItems({ placement: false })));
    // While somebody types, the list waits until the hand rests.
    const later = () => { clearTimeout(timer); timer = window.setTimeout(read, 150); };
    const stops = [editor.on("change", later), editor.on("selectionChange", later)];
    later();
    return () => { clearTimeout(timer); stops.forEach((stop) => stop()); };
  }, [editor, any]);
  return remarks;
}
