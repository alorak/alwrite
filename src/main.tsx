import "@docx-editor.dev/core/styles/editor.css";
import "./styles.css";
import "./effects";
import { createRoot } from "react-dom/client";
import { goBack } from "./actions";
import { prepareEditor } from "./android";
import { App } from "./App";
import { isAndroid, onBack, openUrl } from "./platform";

if (isAndroid) {
  document.documentElement.classList.add("android");
  prepareEditor();
  onBack(goBack);
}

// The editor opens links of a document in a new window. That is the browser's job.
window.open = (url) => {
  if (url) void openUrl(String(url)).catch(console.error);
  return null;
};
document.addEventListener("click", (event) => {
  const link = (event.target as Element).closest?.("a[href]");
  if (!link || event.defaultPrevented || link.getAttribute("href")!.startsWith("#")) return;
  event.preventDefault();
  void openUrl((link as HTMLAnchorElement).href).catch(console.error);
});

createRoot(document.getElementById("root")!).render(<App />);
