// What the editor needs to be written in with the keyboards and fingers of Android.

import { useEffect, type RefObject } from "react";
import type { UseZoomResult } from "@docx-editor.dev/react";

const PAGES = ".docx-pages";

/**
 * The editor shows a typed letter a frame later. A keyboard that corrects a word does not wait for
 * that: it removes letters from what the page shows, and the word comes out garbled ("cok" becomes
 * "coçok"). So whatever the editor puts off while it handles a letter is done before the event ends.
 */
function showLettersAtOnce() {
  const { setTimeout: later, clearTimeout: forget, requestAnimationFrame: nextFrame, cancelAnimationFrame: forgetFrame } = window;
  let queue: Map<number, () => void> | null = null;
  let id = 1e12; // Far from the numbers of the browser.
  const put = (work: () => void) => { queue!.set(++id, work); return id; };
  const drain = () => {
    if (!queue) return;
    // Every step may put off the next one; a loop that never ends is left to the browser again.
    for (let step = 0; queue.size && step < 50; step++) {
      const [key, work] = queue.entries().next().value!;
      queue.delete(key);
      try { work(); } catch (error) { reportError(error); }
    }
    const left = queue;
    queue = null;
    left.forEach((work) => later.call(window, work, 0));
  };
  Object.assign(window, {
    setTimeout: (work: (...values: unknown[]) => void, delay = 0, ...values: unknown[]) =>
      queue && !delay && typeof work === "function" ? put(() => work(...values)) : later.call(window, work, delay, ...values),
    clearTimeout: (key?: number) => { if (!queue?.delete(key!)) forget.call(window, key); },
    requestAnimationFrame: (work: FrameRequestCallback) => (queue ? put(() => work(performance.now())) : nextFrame.call(window, work)),
    cancelAnimationFrame: (key: number) => { if (!queue?.delete(key)) forgetFrame.call(window, key); },
  });
  addEventListener("beforeinput", (event) => {
    if (queue || !(event.target as Element).closest?.(PAGES)) return;
    queue = new Map();
    later.call(window, drain, 0); // In case the event does not get as far as the listener below.
  }, true);
  addEventListener("beforeinput", drain);
}

/**
 * A long press selects a word, and Android offers to cut and copy it. The editor's own menu would
 * take its place and close the keyboard, so only the right button of a mouse opens that one. The
 * event itself is no help: moving a selection handle says it came from a mouse.
 */
function leaveLongPressToAndroid() {
  let rightButton = false;
  addEventListener("pointerdown", (event) => { rightButton = event.pointerType === "mouse" && event.button === 2; }, true);
  addEventListener("contextmenu", (event) => { if (!rightButton && (event.target as Element).closest?.(PAGES)) event.stopImmediatePropagation(); }, true);
}

/**
 * The document keeps its caret while a button is tapped, and Android brings up the keyboard on any
 * tap while there is a caret. A closed keyboard only opens for a tap in the text.
 */
function openKeyboardForTextOnly() {
  const isOpen = () => innerHeight < screen.height * 0.72;
  addEventListener("pointerdown", (event) => {
    const inText = !!(event.target as Element).closest?.(PAGES);
    if (!inText && isOpen()) return;
    for (const pages of document.querySelectorAll<HTMLElement>(PAGES)) pages.inputMode = inText ? "" : "none";
  }, true);
}

export function prepareEditor() {
  showLettersAtOnce();
  openKeyboardForTextOnly();
  leaveLongPressToAndroid();
}

const MAX_ZOOM = 4;

/** Two fingers zoom the document. The pages are only scaled while they move, and laid out once at the end. */
export function usePinchZoom(host: RefObject<HTMLElement | null>, zoom: UseZoomResult) {
  useEffect(() => {
    const viewport = host.current?.querySelector<HTMLElement>(".docx-editor__scroll-container");
    if (!viewport) return;
    let pinch: { distance: number; x: number; y: number; scale: number; pages: HTMLElement } | null = null;
    const measure = ([a, b]: TouchList) => ({
      distance: Math.hypot(a!.clientX - b!.clientX, a!.clientY - b!.clientY), x: (a!.clientX + b!.clientX) / 2, y: (a!.clientY + b!.clientY) / 2,
    });
    const start = (event: TouchEvent) => {
      const pages = viewport.querySelector<HTMLElement>(PAGES);
      if (event.touches.length !== 2 || !pages) return;
      event.preventDefault();
      pinch = { ...measure(event.touches), scale: 1, pages };
      const box = pages.getBoundingClientRect();
      pages.style.transformOrigin = `${pinch.x - box.left}px ${pinch.y - box.top}px`;
    };
    const move = (event: TouchEvent) => {
      if (!pinch || event.touches.length !== 2) return;
      event.preventDefault();
      const now = measure(event.touches);
      pinch.scale = Math.min(MAX_ZOOM / zoom.zoom, Math.max(0.25 / zoom.zoom, now.distance / pinch.distance));
      pinch.pages.style.transform = `translate(${now.x - pinch.x}px, ${now.y - pinch.y}px) scale(${pinch.scale})`;
    };
    const end = () => {
      if (!pinch) return;
      const { pages, x, y, scale } = pinch;
      pinch = null;
      const box = pages.getBoundingClientRect(); // Where the fingers left it.
      const inside = { x: (x - box.left) / box.width, y: (y - box.top) / box.height };
      pages.style.transform = pages.style.transformOrigin = "";
      if (Math.abs(scale - 1) < 0.03) return;
      // Smaller than the screen helps nobody: the page snaps to the width again.
      if (scale < 1 && box.width <= viewport.clientWidth) zoom.auto();
      else zoom.setZoom(zoom.zoom * scale);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const after = pages.getBoundingClientRect();
        viewport.scrollBy(after.left + inside.x * after.width - x, after.top + inside.y * after.height - y);
      }));
    };
    viewport.addEventListener("touchstart", start, { passive: false });
    viewport.addEventListener("touchmove", move, { passive: false });
    viewport.addEventListener("touchend", end);
    viewport.addEventListener("touchcancel", end);
    return () => {
      viewport.removeEventListener("touchstart", start);
      viewport.removeEventListener("touchmove", move);
      viewport.removeEventListener("touchend", end);
      viewport.removeEventListener("touchcancel", end);
    };
  }, [host, zoom.zoom, zoom.setZoom, zoom.auto]);
}
