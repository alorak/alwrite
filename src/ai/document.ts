// The document as the assistant sees it: every paragraph and table with a
// short name, and the changes it can ask for. Works on any automation host,
// so the tests need no browser.

import type { AutomationBatchRequest, AutomationBatchResponse } from "@docx-editor.dev/core/automation";
import { hunks } from "./diff";
import type { Edit } from "./edits";

type Operation = AutomationBatchRequest["operations"][number];
type Handle = Extract<Operation, { op: "getBody" }>["document"];
export type Execute = (request: AutomationBatchRequest) => AutomationBatchResponse | null;

interface Block { id: string; handle: Handle; text: string; style: string }
interface Table { id: string; handle: Handle; rows: { handle: Handle; cells: Block[][] }[] }
export interface Snapshot { revision: number; blocks: Map<string, Block>; tables: Map<string, Table>; lines: Map<string, string>; styles: string[] }

export class EditError extends Error {}

/** Results of reading operations; anything that cannot be read is skipped by the caller. */
function read(execute: Execute, operations: Operation[]) {
  if (!operations.length) return { values: [], revision: 0 };
  const response = execute({ operations });
  if (!response) throw new EditError("closed");
  return { values: response.results.map((result) => (result.status === "ok" ? (result.value as { handle?: Handle; handles?: Handle[]; text?: string; name?: string; styles?: { name: string; type: string; hidden: boolean }[] }) : null)), revision: response.revision };
}

/** Gives names that stay the same for as long as the conversation lasts. */
export class DocumentReader {
  private names = new Map<string, string>();
  private counts: Record<string, number> = {};
  constructor(private execute: Execute) {}

  private name(letter: "P" | "T", handle: Handle) {
    let name = this.names.get(String(handle.ref));
    if (!name) {
      name = letter + (this.counts[letter] = (this.counts[letter] ?? 0) + 1);
      this.names.set(String(handle.ref), name);
    }
    return name;
  }

  read(): Snapshot {
    const run = (operations: Operation[]) => read(this.execute, operations).values;
    const document = run([{ op: "getDocument" }])[0]?.handle;
    const body = document && run([{ op: "getBody", document }])[0]?.handle;
    if (!document || !body) throw new EditError("closed");
    const blocks = new Map<string, Block>();
    const lines = new Map<string, string>();

    const paragraphsOf = (bodies: Handle[]) => run(bodies.map((entry) => ({ op: "getParagraphs", body: entry }))).map((value) => value?.handles ?? []);
    const load = (handles: Handle[]) => {
      const texts = run(handles.map((target) => ({ op: "getText", target })));
      const styles = run(handles.map((paragraph) => ({ op: "getStyle", span: { paragraph } })));
      return handles.map((handle, index) => {
        const block: Block = { id: this.name("P", handle), handle, text: texts[index]?.text ?? "", style: styles[index]?.name ?? "" };
        blocks.set(block.id, block);
        return block;
      });
    };
    const all = load(paragraphsOf([body])[0]!);

    // Which paragraphs belong to which cell.
    const tables = new Map<string, Table>();
    const tableAt = new Map<string, Table>();
    const inside = new Set<string>();
    const tableHandles = run([{ op: "getTables", scope: { body } }])[0]?.handles ?? [];
    const rows = run(tableHandles.map((table) => ({ op: "getTableRows", table })));
    const cells = run(rows.flatMap((value) => (value?.handles ?? []).map((row): Operation => ({ op: "getTableCells", row }))));
    const cellBodies = run(cells.flatMap((value) => (value?.handles ?? []).map((cell): Operation => ({ op: "getTableCellBody", cell }))));
    const cellParagraphs = paragraphsOf(cellBodies.flatMap((value) => value?.handle ?? []));
    let row = 0;
    let cell = 0;
    tableHandles.forEach((handle, index) => {
      const table: Table = { id: this.name("T", handle), handle, rows: [] };
      for (const rowHandle of rows[index]?.handles ?? []) {
        const entry: Table["rows"][number] = { handle: rowHandle, cells: [] };
        for (const _ of cells[row++]?.handles ?? []) entry.cells.push((cellParagraphs[cell++] ?? []).flatMap((paragraph) => blocks.get(this.name("P", paragraph)) ?? []));
        table.rows.push(entry);
      }
      tables.set(table.id, table);
      const members = table.rows.flatMap((entry) => entry.cells.flat());
      members.forEach((block) => inside.add(block.id));
      if (members[0]) tableAt.set(members[0].id, table);
    });

    const show = (block: Block) => `${block.id}${block.style && !/^normal$/i.test(block.style) ? ` [${block.style}]` : ""} ${block.text}`.trimEnd();
    for (const block of all) {
      const table = tableAt.get(block.id);
      if (table && !lines.has(table.id)) {
        lines.set(table.id, [`${table.id} table, ${table.rows.length} rows`,
          ...table.rows.map((entry, index) => `  row ${index + 1}: ${entry.cells.map((parts) => parts.map((part) => `${part.id} ${part.text}`.trimEnd()).join(" ¶ ")).join(" | ")}`)].join("\n"));
      }
      if (!inside.has(block.id)) lines.set(block.id, show(block));
    }

    // Headers and footers, once each although several sections can share them.
    const sections = run([{ op: "getSections", document }])[0]?.handles ?? [];
    for (const kind of ["header", "footer"] as const) {
      const bodies = run(sections.flatMap((section) => (["default", "first", "even"] as const).map((variant): Operation => ({ op: "getFurniture", section, kind, variant }))));
      const unique = new Map(bodies.flatMap((value) => (value?.handle ? [[String(value.handle.ref), value.handle] as const] : [])));
      for (const handles of paragraphsOf([...unique.values()])) for (const block of load(handles)) if (block.text) lines.set(block.id, `${kind} ${show(block)}`);
    }

    const styles = run([{ op: "getStyles" }])[0]?.styles ?? [];
    const { revision } = read(this.execute, [{ op: "getDocument" }]);
    return { revision, blocks, tables, lines, styles: styles.filter((style) => style.type === "paragraph" && !style.hidden).map((style) => style.name).slice(0, 60) };
  }
}

export const describe = (snapshot: Snapshot) =>
  `<document>\n${[...snapshot.lines.values()].join("\n")}\n</document>\n<styles>${snapshot.styles.join(", ")}</styles>`;

/** Only what changed since `before`; null when nothing did. */
export function describeChanges(before: Snapshot, after: Snapshot): string | null {
  const parts: string[] = [];
  let previous = "the start";
  for (const [id, line] of after.lines) {
    if (!before.lines.has(id)) parts.push(`new, after ${previous}: ${line}`);
    else if (before.lines.get(id) !== line) parts.push(`now: ${line}`);
    previous = id;
  }
  const removed = [...before.lines.keys()].filter((id) => !after.lines.has(id));
  if (removed.length) parts.push(`removed: ${removed.join(", ")}`);
  return parts.length ? `<document_changes>\n${parts.join("\n")}\n</document_changes>` : null;
}

// ---- Changing ----------------------------------------------------------------

const block = (snapshot: Snapshot, id: string | undefined) => {
  const found = snapshot.blocks.get(id ?? "");
  if (!found) throw new EditError(`There is no paragraph ${id}.`);
  return found;
};
const table = (snapshot: Snapshot, id: string | undefined) => {
  const found = snapshot.tables.get(id ?? "");
  if (!found) throw new EditError(`There is no table ${id}.`);
  return found;
};

/** Where `find` is in the text; without it, all of the text. */
function range(text: string, find: string | undefined) {
  if (!find) return { start: 0, end: text.length };
  const start = text.indexOf(find);
  if (start < 0) throw new EditError(`The paragraph does not contain “${find}”.`);
  return { start, end: start + find.length };
}

/** The texts before and after, for showing the suggestion. */
export function preview(snapshot: Snapshot, edit: Edit): { before: string; after: string } {
  const row = (cells: string[]) => cells.join(" | ");
  switch (edit.action) {
    case "replace": {
      const { text } = block(snapshot, edit.block);
      const { start, end } = range(text, edit.find);
      return { before: text, after: text.slice(0, start) + edit.text + text.slice(end) };
    }
    case "insert": block(snapshot, edit.block); return { before: "", after: edit.text! };
    case "delete": return { before: block(snapshot, edit.block).text, after: "" };
    case "style": case "format": {
      const { text } = block(snapshot, edit.block);
      const { start, end } = range(text, edit.find);
      return { before: text.slice(start, end), after: text.slice(start, end) };
    }
    case "insert_row": table(snapshot, edit.table); return { before: "", after: row(edit.cells!) };
    case "delete_row": {
      const entry = table(snapshot, edit.table).rows[edit.row! - 1];
      if (!entry) throw new EditError(`${edit.table} has no row ${edit.row}.`);
      return { before: row(entry.cells.map((cell) => cell.map((part) => part.text).join(" "))), after: "" };
    }
    case "insert_table": block(snapshot, edit.block); return { before: "", after: edit.rows!.map(row).join("\n") };
    case "delete_table": return { before: table(snapshot, edit.table).rows.map((entry) => row(entry.cells.map((cell) => cell.map((part) => part.text).join(" ")))).join("\n"), after: "" };
  }
}

/**
 * Makes the changes of one suggestion, one after the other. All of them speak
 * about the document as it was read, so this keeps track of what moved since.
 */
export class Editing {
  private blocks: Map<string, Block>;
  /** What was already added after a paragraph or row, so that the next one goes below it. */
  private added = new Map<string, Handle>();
  constructor(private execute: Execute, private snapshot: Snapshot) { this.blocks = new Map(snapshot.blocks); }

  private run(operation: Operation) {
    const response = this.execute({ operations: [operation] });
    if (!response) throw new EditError("closed");
    const result = response.results[0]!;
    if (result.status === "error") throw new EditError(result.error.message);
    return (result.status === "ok" ? result.value : {}) as { text?: string; handle?: Handle; handles?: Handle[]; span?: { start: { paragraph: Handle } } };
  }

  private textOf = (handle: Handle) => this.run({ op: "getText", target: handle }).text ?? "";

  /** The user may have gone on writing since the suggestion was made. */
  private unchanged(id: string | undefined) {
    const known = this.blocks.get(block(this.snapshot, id).id)!;
    if (this.textOf(known.handle) !== known.text) throw new EditError("changed");
    return known;
  }

  private style(handle: Handle, name: string) {
    const known = this.snapshot.styles.find((entry) => entry.toLowerCase() === name.toLowerCase());
    if (!known) throw new EditError(`There is no style “${name}”.`);
    this.run({ op: "setStyle", span: { paragraph: handle }, name: known });
  }

  private rows = (handle: Handle) => this.run({ op: "getTableRows", table: handle }).handles ?? [];
  private rowIndex(handle: Handle, row: Handle) {
    const index = this.rows(handle).findIndex((entry) => entry.ref === row.ref);
    if (index < 0) throw new EditError("changed");
    return index;
  }

  /** Throws EditError with the reason when the change is not possible. */
  apply(edit: Edit): void {
    const { snapshot } = this;
    switch (edit.action) {
      case "replace": {
        const known = this.unchanged(edit.block);
        const { start, end } = range(known.text, edit.find);
        const text = known.text.slice(0, start) + edit.text + known.text.slice(end);
        // From the end, so that the earlier positions stay right.
        for (const hunk of hunks(known.text, text).reverse()) {
          const point = (offset: number) => ({ paragraph: known.handle, offset });
          if (hunk.start === hunk.end) this.run({ op: "insertText", at: point(hunk.start), text: hunk.text });
          else this.run({ op: "replaceSpan", span: { start: point(hunk.start), end: point(hunk.end) }, text: hunk.text });
        }
        this.blocks.set(known.id, { ...known, text: this.textOf(known.handle) });
        if (edit.style) this.style(known.handle, edit.style);
        break;
      }
      case "insert": {
        const known = block(snapshot, edit.block);
        const where = edit.position ?? "after";
        const heading = /^(heading|title|başlık|konu)/i;
        for (const [index, text] of edit.text!.split("\n").entries()) {
          // Only the first line is the heading, the rest is what stands below it.
          const plain = heading.test(edit.style ?? known.style) && (index > 0 || !edit.style);
          const style = plain ? "Normal" : edit.style;
          const anchor = (where === "after" && this.added.get(known.id)) || known.handle;
          const value = this.run({ op: "insertParagraph", anchor: { paragraph: anchor }, where, text });
          const handle = value.handle ?? value.span?.start.paragraph;
          if (!handle) continue;
          if (where === "after") this.added.set(known.id, handle);
          if (style) this.style(handle, style);
        }
        break;
      }
      case "delete": this.run({ op: "deleteParagraph", paragraph: this.unchanged(edit.block).handle }); break;
      case "style": this.style(block(snapshot, edit.block).handle, edit.style!); break;
      case "format": {
        const known = this.unchanged(edit.block);
        const { start, end } = range(known.text, edit.find);
        const { bold, italic, underline } = edit;
        this.run({ op: "setFont", span: { start: { paragraph: known.handle, offset: start }, end: { paragraph: known.handle, offset: end } },
          font: { ...(bold !== undefined && { bold }), ...(italic !== undefined && { italic }), ...(underline !== undefined && { underline: underline ? "Single" : "None" }) } });
        break;
      }
      case "insert_row": {
        const target = table(snapshot, edit.table);
        const at = Math.min(edit.row ?? target.rows.length, target.rows.length);
        const neighbour = target.rows[Math.max(at - 1, 0)]!;
        const key = `${target.id}:${at}`;
        const last = this.added.get(key);
        const row = last ?? neighbour.handle;
        const below = at > 0 || !!last;
        const values = [neighbour.cells.map((_, index) => edit.cells![index] ?? "")];
        this.run({ op: "insertTableRows", row, location: below ? "after" : "before", count: 1, values });
        const index = this.rowIndex(target.handle, row);
        this.added.set(key, this.rows(target.handle)[below ? index + 1 : index - 1]!);
        break;
      }
      case "delete_row": {
        preview(snapshot, edit); // Checks the number.
        const { handle, rows } = table(snapshot, edit.table);
        this.run({ op: "updateTable", table: handle, mutation: { kind: "deleteRows", index: this.rowIndex(handle, rows[edit.row! - 1]!.handle), count: 1 } });
        break;
      }
      case "insert_table": {
        const rows = edit.rows!;
        const columnCount = Math.max(...rows.map((row) => row.length));
        const known = block(snapshot, edit.block);
        const after = edit.position !== "before";
        this.run({ op: "insertTable", span: { paragraph: (after && this.added.get(known.id)) || known.handle }, location: after ? "After" : "Before",
          rowCount: rows.length, columnCount, values: rows.map((row) => Array.from({ length: columnCount }, (_, index) => row[index] ?? "")) });
        break;
      }
      case "delete_table": this.run({ op: "updateTable", table: table(snapshot, edit.table).handle, mutation: { kind: "delete" } }); break;
    }
  }
}
