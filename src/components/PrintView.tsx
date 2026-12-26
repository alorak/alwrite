// The editor only paints the pages near the visible part. For printing, a
// second, hidden view of the document is walked through from top to bottom and
// every page is copied into a plain list, which is all the printer gets to see.
// A PDF is written the same way.

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { packagedFonts } from "@docx-editor.dev/fonts";
import { DocxEditor, useFonts } from "@docx-editor.dev/react";
import type { DocxEditorInstance } from "@docx-editor.dev/core/editor";
import { mirrorsForPaper, setTheme, shadowsForPaper } from "../effects";
import { showLineNumbers } from "../line-numbers";
import { breaksIn } from "../page-breaks";
import { displayMode, MODULES } from "../review";

const wait = (time: number) => new Promise((resolve) => setTimeout(resolve, time));

async function until(done: () => boolean, limit: number) {
  const end = performance.now() + limit;
  while (!done()) {
    if (performance.now() > end) throw new Error("timeout");
    await wait(16);
  }
}

/**
 * Joined letters come out of a PDF as other ones: "Defter" would be found and copied as "DePer".
 * Word does not join them either, unless told to. Every run keeps its width, so no line moves.
 */
function separateLetters(page: HTMLElement, copy: HTMLElement) {
  const runs = page.querySelectorAll<HTMLElement>(".layout-run-text");
  copy.querySelectorAll<HTMLElement>(".layout-run-text").forEach((run, index) => {
    if (run.style.fontVariantLigatures !== "normal") return;
    run.style.width = getComputedStyle(runs[index]!).width; // Unlike the size on screen, the same in a turned text box.
    run.style.fontVariantLigatures = "none";
  });
}

/** A canvas does not keep its picture when it is copied. */
function copyPage(page: HTMLElement): HTMLElement {
  const copy = page.cloneNode(true) as HTMLElement;
  separateLetters(page, copy);
  const canvases = page.querySelectorAll("canvas");
  copy.querySelectorAll("canvas").forEach((canvas, index) => canvas.getContext("2d")?.drawImage(canvases[index]!, 0, 0));
  shadowsForPaper(page, copy);
  mirrorsForPaper(copy);
  copy.querySelectorAll(".docx-hf-edit-hint").forEach((hint) => hint.remove());
  copy.querySelectorAll("[id]").forEach((element) => element.removeAttribute("id"));
  copy.querySelectorAll("[contenteditable]").forEach((element) => element.removeAttribute("contenteditable"));
  for (const text of breaksIn(copy)) text.data = text.data.replaceAll("\f", "");
  Object.assign(copy.style, { position: "relative", inset: "auto", top: "0", left: "0", margin: "0", transform: "none" });
  return copy;
}

/** The editor drops a font it no longer needs, although the copied pages still use it. */
function keepFonts(output: HTMLElement) {
  const used = new Set([...output.querySelectorAll<HTMLElement>("[style*=font-family]")].flatMap((element) => element.style.fontFamily.split(",").map((name) => name.trim().replace(/^"|"$/g, ""))));
  const faces = [...document.fonts].filter((face) => used.has(face.family.replace(/^"|"$/g, "")));
  const returned = new Set<FontFace>();
  const check = () => { for (const face of faces) if (!document.fonts.has(face)) { document.fonts.add(face); returned.add(face); } };
  const timer = setInterval(check, 100);
  return () => { clearInterval(timer); returned.forEach((face) => document.fonts.delete(face)); };
}

async function collect(host: HTMLElement, editor: DocxEditorInstance, output: HTMLElement) {
  const viewport = host.querySelector<HTMLElement>(".docx-editor__scroll-container")!;
  const pages = () => host.querySelectorAll<HTMLElement>(".docx-page");
  // Long documents are laid out in steps; the editor marks its pages until the last one stands.
  // The lines are set again when a font arrives, which shows in the names they use.
  let count = 0;
  let known = "";
  let since = performance.now();
  await until(() => {
    count = editor.snapshot().page.total;
    const state = [count, document.fonts.size, ...new Set([...host.querySelectorAll<HTMLElement>(".layout-run-text")].map((run) => run.style.fontFamily))].join();
    if (state !== known) { known = state; since = performance.now(); }
    return count > 0 && !host.querySelector("[data-docx-layout-pending]") && document.fonts.status === "loaded" && performance.now() - since > 700;
  }, 600_000);
  await document.fonts.ready;
  let size: { width: number; height: number } | null = null;
  const names = new Map<string, string>();
  for (let index = 0; index < count; index++) {
    const page = () => host.querySelector<HTMLElement>(`.docx-page[data-page-index="${index}"]`);
    if (!page()) viewport.scrollTop = (viewport.scrollHeight / count) * index;
    await until(() => !!page(), 5000);
    viewport.scrollTop = page()!.offsetTop;
    await until(() => page()?.dataset.materialized === "true", 5000);
    await Promise.all([...page()!.querySelectorAll("img")].map((image) => image.decode().catch(() => undefined)));
    const { width, height } = page()!.getBoundingClientRect();
    size ??= { width, height };
    const name = `${width}x${height}`;
    if (!names.has(name)) names.set(name, `p${names.size}`);
    const sheet = document.createElement("div");
    sheet.className = "print-sheet";
    Object.assign(sheet.style, { width: `${width}px`, height: `${height - 1}px` }); // A rounding error would add an empty page.
    sheet.style.setProperty("page", names.get(name)!);
    sheet.append(copyPage(page()!));
    output.append(sheet);
  }
  if (!size || pages().length === 0) throw new Error("no pages");
  const rules = [`@page { size: ${size.width}px ${size.height}px; margin: 0; }`,
    ...[...names].map(([name, page]) => `@page ${page} { size: ${name.replace("x", "px ")}px; margin: 0; }`)];
  const style = document.createElement("style");
  style.textContent = rules.join("\n");
  output.prepend(style);
  return size;
}

/** `output` prints or writes what stands ready, on paper of this size in points. */
export function PrintView({ bytes, changes, output: send, onDone }: { bytes: Uint8Array; changes: boolean; output: (width: number, height: number) => Promise<void>; onDone: (error?: string) => void }) {
  const fonts = useFonts(packagedFonts());
  const host = useRef<HTMLDivElement>(null);
  const output = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const start = async (editor: unknown) => {
    const hide = showLineNumbers(host.current!, editor as DocxEditorInstance);
    try {
      for (const place of [host, output]) setTheme(place.current!, editor as DocxEditorInstance);
      const size = await collect(host.current!, editor as DocxEditorInstance, output.current!);
      if (!alive.current) return;
      await wait(50);
      const release = keepFonts(output.current!);
      try { await send(size.width * 0.75, size.height * 0.75); } // CSS pixels to points
      finally { release(); }
      onDone();
    } catch (error) {
      console.error(error);
      if (alive.current) onDone(error instanceof Error ? error.message : String(error));
    } finally { hide(); }
  };
  return createPortal(
    <>
      <div ref={host} className="docx-editor print-source" aria-hidden inert>
        <DocxEditor.Root document={bytes} fonts={fonts} mode="view" modules={MODULES} reviewDisplayMode={displayMode(changes)} zoom={1} colorMode="light" onReady={(editor) => void start(editor)}>
          <DocxEditor.Viewport style={{ width: 1400, height: 1800 }}><DocxEditor.Content /></DocxEditor.Viewport>
        </DocxEditor.Root>
      </div>
      <div ref={output} className="docx-editor print-output" aria-hidden />
    </>, document.body);
}
