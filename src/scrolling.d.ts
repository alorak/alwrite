// Newer browsers return a promise from these, which TypeScript does not know yet. An effect that
// passes it on by accident gives React something it cannot call as a cleanup, and the whole page
// disappears. With the promise in the types such an effect does not compile.
interface Element {
  scroll(options?: ScrollToOptions): Promise<void>;
  scrollTo(options?: ScrollToOptions): Promise<void>;
  scrollBy(options?: ScrollToOptions): Promise<void>;
  scrollIntoView(options?: boolean | ScrollIntoViewOptions): Promise<void>;
}
