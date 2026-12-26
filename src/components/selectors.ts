import type { EditorSnapshot } from "@docx-editor.dev/core/contracts/editor";

export const selectCurrentPage = (snapshot: EditorSnapshot) => (snapshot.page.total > 0 ? snapshot.page : null);
export const selectOpening = (snapshot: EditorSnapshot) => snapshot.isLoading || snapshot.isOpening === true;
export const selectFailure = (snapshot: EditorSnapshot) => snapshot.openFailure ?? null;
export const selectHasSelection = (snapshot: EditorSnapshot) => !snapshot.selectionCollapsed;
export const selectProtection = (snapshot: EditorSnapshot) => (snapshot.documentProtection?.enforced ? snapshot.documentProtection : null);
export const selectLocked = (snapshot: EditorSnapshot) => Boolean(snapshot.writeLock);
