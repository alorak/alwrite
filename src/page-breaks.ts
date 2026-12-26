// The editor keeps a page break as a form feed in the text of a line. Chromium
// draws nothing for it, WebKit a box with a question mark. The text belongs to
// the editor, so on screen it only gets a font with an empty glyph for it.

/** Made by scripts/page-break-font.py. */
const FONT = "AAEAAAAKAIAAAwAgT1MvMkTsQagAAAEoAAAAYGNtYXAADABfAAABkAAAADRnbHlmAAAAAAAAAcwAAAABaGVhZC2/mTQAAACsAAAANmhoZWEDIf86AAAA5AAAACRobXR4AAAAAAAAAYgAAAAGbG9jYQAAAAAAAAHEAAAABm1heHAAAwACAAABCAAAACBuYW1l2hLG1AAAAdAAAABpcG9zdAADAAAAAAI8AAAAIAABAAAAAQAABbNafV8PPPUAAwPoAAAAAOdUrCoAAAAA51SsKgAAAAAAAAAAAAAAAwACAAAAAAAAAAEAAAMg/zgAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAEAAAACAAAAAAAAAAAAAgAAAAAAAAAAAAAAAAAAAAAAAwAAAZAABQAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAPz8/PwAAAAwADAMg/zgAAAMgAMgAAAAAAAAAAAAAAAAAAAAgAAAAAAAAAAAAAAAAAAIAAAADAAAAFAADAAEAAAAUAAQAIAAAAAQABAABAAAADP//AAAADP////UAAQAAAAAAAAAAAAAAAAAAAAAAAAAEADYAAQAAAAAAAQAKAAAAAQAAAAAAAgAHAAoAAwABBAkAAQAUABEAAwABBAkAAgAOACVQYWdlIEJyZWFrUmVndWxhcgBQAGEAZwBlACAAQgByAGUAYQBrAFIAZQBnAHUAbABhAHIAAAAAAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";
const FAMILY = "Page Break";
let loaded = false;

export function breaksIn(root: Node): Text[] {
  const found: Text[] = [];
  if (root instanceof Text && root.data.includes("\f")) found.push(root);
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) if ((texts.currentNode as Text).data.includes("\f")) found.push(texts.currentNode as Text);
  return found;
}

/** Hides the breaks in everything that appears below this element. */
export function hidePageBreaks(root: HTMLElement): () => void {
  if (!loaded) {
    loaded = true;
    const face = new FontFace(FAMILY, Uint8Array.from(atob(FONT), (char) => char.charCodeAt(0)), { unicodeRange: "U+C" });
    document.fonts.add(face);
    void face.load();
  }
  const mark = (node: Node) => {
    for (const { data, parentElement } of breaksIn(node)) {
      // WebKitGTK draws its box whatever the font; a break mostly has an element of its own.
      if (parentElement && data === "\f") parentElement.style.setProperty("-webkit-text-fill-color", "transparent");
      if (parentElement && !parentElement.style.fontFamily.includes(FAMILY)) parentElement.style.fontFamily = `"${FAMILY}", ${getComputedStyle(parentElement).fontFamily}`;
    }
  };
  mark(root);
  const observer = new MutationObserver((changes) => {
    for (const change of changes) {
      if (change.type === "childList") change.addedNodes.forEach(mark);
      else mark(change.target);
    }
  });
  observer.observe(root, { childList: true, characterData: true, subtree: true });
  return () => observer.disconnect();
}
