// Word by word comparison: shows a suggestion and changes only what differs,
// so the formatting of everything else in the paragraph stays.

export interface Piece { kind: "same" | "add" | "remove"; text: string }

const words = (text: string) => text.match(/[\p{L}\p{N}\p{M}]+|\s|[^\s]/gu) ?? [];

export function compare(before: string, after: string): Piece[] {
  const a = words(before);
  const b = words(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(start, a.length - end);
  const y = b.slice(start, b.length - end);

  const pieces: Piece[] = [];
  const push = (kind: Piece["kind"], text: string) => {
    if (!text) return;
    const last = pieces.at(-1);
    if (last?.kind === kind) last.text += text;
    else pieces.push({ kind, text });
  };
  push("same", a.slice(0, start).join(""));
  if (x.length * y.length > 4_000_000 || !x.length || !y.length) {
    push("remove", x.join(""));
    push("add", y.join(""));
  } else {
    // Length of the longest common part of what is left on both sides.
    const width = y.length + 1;
    const table = new Uint32Array((x.length + 1) * width);
    for (let i = x.length - 1; i >= 0; i--) {
      for (let j = y.length - 1; j >= 0; j--) {
        table[i * width + j] = x[i] === y[j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { push("same", x[i]!); i++; j++; }
      else if (i < x.length && (j === y.length || table[(i + 1) * width + j]! >= table[i * width + j + 1]!)) push("remove", x[i++]!);
      else push("add", y[j++]!);
    }
  }
  push("same", a.slice(a.length - end).join(""));
  return join(pieces);
}

/** Two changed words with only a space between them read better as one change. */
function join(pieces: Piece[]): Piece[] {
  const result: Piece[] = [];
  for (let index = 0; index < pieces.length;) {
    let removed = "";
    let added = "";
    let at = index;
    while (at < pieces.length) {
      const { kind, text } = pieces[at]!;
      if (kind === "remove") removed += text;
      else if (kind === "add") added += text;
      else if ((removed || added) && /^ $/.test(text) && at + 1 < pieces.length) { removed += text; added += text; }
      else break;
      at++;
    }
    if (at === index) { result.push(pieces[index]!); index++; continue; }
    if (removed) result.push({ kind: "remove", text: removed });
    if (added) result.push({ kind: "add", text: added });
    index = at;
  }
  return result;
}

export interface Hunk { start: number; end: number; text: string }

/** Pictures, notes and page breaks inside the text; a model cannot write them, so it must not remove them either. */
const FIXED = /[\uFFFC\f]/;

/** What has to be replaced where to get from one text to the other. */
export function hunks(before: string, after: string): Hunk[] {
  const result: Hunk[] = [];
  let at = 0;
  const pieces = compare(before, after);
  for (let index = 0; index < pieces.length; index++) {
    const piece = pieces[index]!;
    if (piece.kind === "same") { at += piece.text.length; continue; }
    const removed = piece.kind === "remove" ? piece.text : "";
    const next = pieces[index + 1];
    const added = (piece.kind === "add" ? piece.text : next?.kind === "add" ? (index++, next.text) : "").replace(/[\uFFFC\f]/g, "");
    let text = added;
    let offset = at;
    for (const part of removed.split(/([\uFFFC\f])/)) {
      if (part && !FIXED.test(part)) { result.push({ start: offset, end: offset + part.length, text }); text = ""; }
      offset += part.length;
    }
    if (text) result.push({ start: at, end: at, text });
    at += removed.length;
  }
  return result;
}
