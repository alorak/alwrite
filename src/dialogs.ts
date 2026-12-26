// Questions and short messages, asked from anywhere and drawn by <Dialogs/>.

import { createStore } from "./store";

export interface Choice { id: string; label: string; kind?: "primary" | "danger"; note?: string }
export interface Question { eyebrow?: string; title: string; text: string; items?: string[]; choices: Choice[]; field?: "password" | "name"; answer: (id: string | null) => void }
export interface Toast { id: number; text: string }

const store = createStore<{ questions: Question[]; toast: Toast | null }>({ questions: [], toast: null });
export const useDialogs = store.use;

/** The id of the chosen button, or what was typed into its field; null when the question is dismissed. */
export const ask = (question: Omit<Question, "answer">): Promise<string | null> => new Promise((resolve) => {
  const entry: Question = {
    ...question,
    answer: (id) => {
      store.set({ questions: store.get().questions.filter((other) => other !== entry) });
      resolve(id);
    },
  };
  store.set({ questions: [...store.get().questions, entry] });
});

let timer: ReturnType<typeof setTimeout> | undefined;

export function toast(text: string) {
  clearTimeout(timer);
  store.set({ toast: { id: Date.now(), text } });
  timer = setTimeout(() => store.set({ toast: null }), Math.min(9000, 2600 + text.length * 45));
}
