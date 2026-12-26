// Who writes, and whether what they write is marked as a change.

import { ask } from "./dialogs";
import { changed, update } from "./documents";
import { t } from "./i18n";
import { changeSettings, getSettings } from "./settings";

/** The name for comments and changes. Asked for once, when it is needed first; null when the user backs out. */
export async function askAuthor(): Promise<string | null> {
  const { author } = getSettings();
  if (author) return author;
  const name = await ask({ title: t("authorTitle"), text: t("authorHint"), field: "name", choices: [{ id: "ok", label: t("continue") }] });
  if (name) changeSettings({ author: name });
  return name;
}

export async function setTracking(key: string, tracking: boolean) {
  if (tracking && !(await askAuthor())) return;
  update(key, { tracking });
  changed(key); // The file says it as well.
}
