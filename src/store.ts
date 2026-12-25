import { useSyncExternalStore } from "react";

/** State that code outside React can change too. */
export function createStore<T extends object>(initial: T) {
  let state = initial;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  return {
    get: () => state,
    set(change: Partial<T>) { state = { ...state, ...change }; listeners.forEach((listener) => listener()); },
    use: () => useSyncExternalStore(subscribe, () => state),
  };
}
