import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export interface MenuItem { id: string; label: string; icon?: ReactNode; shortcut?: string; checked?: boolean; disabled?: boolean; run: () => void }

/** A button with a list of actions. The list keeps the caret in the document. */
export function Dropdown({ label, button, className, items }: { label: string; button: ReactNode; className: string; items: (MenuItem | null)[] }) {
  const [place, setPlace] = useState<{ top: number; right: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!place) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent) {
        const entries = [...panel.current!.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (step) {
          event.preventDefault();
          const at = entries.indexOf(document.activeElement as HTMLButtonElement);
          entries[(at + step + entries.length) % entries.length]?.focus();
        } else if (event.key === "Escape") { setPlace(null); trigger.current?.focus(); }
      } else if (event.type === "resize" || !(panel.current?.contains(event.target as Node) || trigger.current?.contains(event.target as Node))) setPlace(null);
    };
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("keydown", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", close, true);
      document.removeEventListener("keydown", close, true);
      window.removeEventListener("resize", close);
    };
  }, [place]);

  const toggle = () => {
    const box = trigger.current!.getBoundingClientRect();
    setPlace(place ? null : { top: box.bottom + 6, right: Math.max(8, innerWidth - box.right) });
  };
  return (
    <>
      <button ref={trigger} type="button" className={className} title={label} aria-label={label} aria-haspopup="menu" aria-expanded={!!place} aria-controls={place ? id : undefined}
        onMouseDown={(event) => event.preventDefault()} onClick={toggle}>{button}</button>
      {place && createPortal(
        <div ref={panel} id={id} role="menu" className="dropdown-panel" style={{ ...place, maxHeight: `calc(100dvh - ${Math.round(place.top) + 8}px)` }}>
          {items.map((item, index) => item ? (
            <button key={item.id} type="button" role={item.checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={item.checked} disabled={item.disabled}
              onMouseDown={(event) => event.preventDefault()} onClick={() => { setPlace(null); item.run(); }}>
              <span className="dropdown-icon">{item.icon}</span><span className="dropdown-label">{item.label}</span>
              {item.shortcut && <kbd>{item.shortcut}</kbd>}{item.checked && <span className="dropdown-check" aria-hidden>✓</span>}
            </button>
          ) : <hr key={index} />)}
        </div>, document.body)}
    </>
  );
}
