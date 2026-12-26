import { collectReviewItems, readOoxmlPart } from "@docx-editor.dev/core/store";
import { describe, expect, it } from "vitest";
import { collect, marked, MODULES, threads } from "../src/review";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const by = (id: number) => `w:id="${id}" w:author="Ada" w:date="2026-01-02T03:04:05Z"`;
const text = (value: string) => `<w:r><w:t xml:space="preserve">${value}</w:t></w:r>`;
function part(name: string, xml: string) {
  const read = readOoxmlPart(xml, { name, contentType: "application/xml" });
  if (!read.ok) throw new Error("unreadable");
  return read.part;
}
const story = (body: string) => part("/word/document.xml", `<w:document ${W}><w:body>${body}</w:body></w:document>`);
const comments = part("/word/comments.xml", `<w:comments ${W}>${[1, 2].map((id) => `<w:comment ${by(id)}><w:p>${text(`Note ${id}`)}</w:p></w:comment>`).join("")}</w:comments>`);
const body = `<w:p>${text("Plain")}</w:p>
  <w:p><w:commentRangeStart w:id="1"/><w:commentRangeStart w:id="2"/>${text("Noted")}<w:commentRangeEnd w:id="1"/><w:commentRangeEnd w:id="2"/><w:r><w:commentReference w:id="1"/></w:r><w:r><w:commentReference w:id="2"/></w:r></w:p>
  <w:p>${text("Cost ")}<w:del ${by(3)}><w:r><w:delText>100</w:delText></w:r></w:del><w:ins ${by(4)}>${text("150")}</w:ins></w:p>
  <w:tbl><w:tr><w:tc><w:p><w:ins ${by(5)}>${text("Cell")}</w:ins></w:p></w:tc></w:tr></w:tbl><w:p>${text("End")}</w:p>`;

describe("comments and changes", () => {
  it("finds the paragraphs that matter, however deep they are", () => {
    expect(marked(story(body).root as never)).toHaveLength(3);
    expect(marked(story(`<w:p>${text("Plain")}</w:p>`).root as never)).toHaveLength(0);
    // The paragraph after a deleted paragraph mark takes part in that change.
    expect(marked(story(`<w:p><w:pPr><w:rPr><w:del ${by(1)}/></w:rPr></w:pPr></w:p><w:p>${text("Next")}</w:p>`).root as never)).toHaveLength(2);
  });

  it("answers as the editor would, and again without looking when nothing marked was touched", () => {
    const storyPart = story(body);
    const first = collect({ storyPart, commentsPart: comments });
    expect(first).toEqual(collectReviewItems({ storyPart, commentsPart: comments }));
    const root = storyPart.root as unknown as { children: { children: object[] }[] };
    const edited = (index: number) => ({ ...storyPart, root: { ...root, children: root.children.map((one) => ({ ...one, children: one.children.map((block, at) => at === index ? { ...block } : block) })) } }) as unknown as typeof storyPart;
    const blocks = root.children[0]!.children;
    const plain = blocks.findIndex((block) => (block as { kind: string }).kind !== "textValue");
    expect(collect({ storyPart: edited(plain), commentsPart: comments })).toBe(first);
    const noted = blocks.findIndex((block, index) => index > plain && (block as { kind: string }).kind !== "textValue");
    expect(collect({ storyPart: edited(noted), commentsPart: comments })).not.toBe(first);
    expect(collect({ storyPart })).not.toBe(first);
  });

  it("counts a change in a text box once, although the file holds the box twice", () => {
    const box = `<w:p><w:ins ${by(6)}>${text("Boxed")}</w:ins></w:p>`;
    const mc = 'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"';
    const both = `<w:p><w:r><mc:AlternateContent ${mc}><mc:Choice Requires="wps"><w:txbxContent>${box}</w:txbxContent></mc:Choice><mc:Fallback><w:txbxContent>${box}</w:txbxContent></mc:Fallback></mc:AlternateContent></w:r></w:p>`;
    expect(collect({ storyPart: story(both) }).map((item) => item.kind === "revision" && item.text)).toEqual(["Boxed"]);
  });

  it("names only the changes that lie within one paragraph", () => {
    const storyPart = story(body);
    const items = collect({ storyPart }).filter((item) => item.kind === "revision");
    const paragraph = items[0]!.ranges[0]!.start.paragraphId;
    const { revisionItemsOfParagraph } = MODULES[0]!.review!;
    expect(revisionItemsOfParagraph(storyPart, paragraph).map((item) => item.id)).toEqual(items.slice(0, -1).map((item) => item.id));
    expect(revisionItemsOfParagraph(storyPart, "nowhere")).toEqual([]);
  });

  it("puts every answer below its first comment, once", () => {
    const comment = (id: string, replyIds: string[], parentId?: string) => ({ kind: "comment", id, key: id, replyIds, ...(parentId && { parentId }) }) as never;
    const list = threads([comment("a", ["b"]), comment("b", ["c"], "a"), comment("c", [], "b"), comment("d", [], "gone")]);
    expect(list.map(({ item, replies }) => [item.id, ...replies.map((reply) => reply.id)])).toEqual([["a", "b", "c"], ["d"]]);
    // Files can claim circles.
    expect(threads([comment("a", ["b"]), comment("b", ["a", "b"], "a")])[0]!.replies).toHaveLength(1);
  });
});
