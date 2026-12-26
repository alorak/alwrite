import type { EditorSnapshot } from "@docx-editor.dev/core/contracts/editor";

export const selectCurrentPage = (snapshot: EditorSnapshot) => (snapshot.page.total > 0 ? snapshot.page : null);
export const selectOpening = (snapshot: EditorSnapshot) => snapshot.isLoading || snapshot.isOpening === true;
export const selectFailure = (snapshot: EditorSnapshot) => snapshot.openFailure ?? null;
export const selectHasSelection = (snapshot: EditorSnapshot) => !snapshot.selectionCollapsed;
export const selectProtection = (snapshot: EditorSnapshot) => (snapshot.documentProtection?.enforced ? snapshot.documentProtection : null);
export const selectViewing = (snapshot: EditorSnapshot) => snapshot.editingMode === "viewing";
export const selectChart = (snapshot: EditorSnapshot) => snapshot.chart;
/** Protected so that whatever is typed counts as a suggestion. */
export const selectOnlyTracked = (snapshot: EditorSnapshot) => Boolean(snapshot.documentProtection?.enforced && snapshot.documentProtection.edit === "trackedChanges");
export const selectLocked = (snapshot: EditorSnapshot) => Boolean(snapshot.writeLock);
