"use client";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
  type KeyboardEvent,
} from "react";

// Your categories as tappable choices under the field: the most used show on focus, and typing narrows them (names that
// start with what you typed come first). Options come from the page's <datalist id="categories">, most used first.
// Picking one fills the field and calls onPick; without onPick the field fires input/change like typing, so autosave runs.
export const categoryOptions = () =>
  [...((document.getElementById("categories") as HTMLDataListElement | null)?.options ?? [])].map(
    (o) => o.value,
  );
const setValue = (el: HTMLInputElement, value: string) =>
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);

export function CategoryInput({
  onPick,
  above = false,
  onKeyDown,
  onFocus,
  onBlur,
  onInput,
  className = "input",
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { onPick?: (value: string) => void; above?: boolean }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(-1);
  // In an autosaving editor: the value last saved, so half-typed text can be put back instead of saved
  const saved = useRef<{ base: string; value: string } | null>(null);
  const q = query.trim().toLowerCase();
  const all = open ? categoryOptions() : [];
  const matches = (
    q
      ? all
          .filter((o) => o.toLowerCase().includes(q))
          .sort(
            (a, b) =>
              Number(!a.toLowerCase().startsWith(q)) - Number(!b.toLowerCase().startsWith(q)),
          )
      : all
  )
    .filter((o) => o.toLowerCase() !== q)
    .slice(0, 8);
  const shown = open && matches.length > 0;

  const autosaving = () => !onPick && !!input.current?.form?.hasAttribute("data-autosave");
  const known = (text: string) =>
    categoryOptions().find((o) => o.toLowerCase() === text.trim().toLowerCase());
  const lastSaved = (el: HTMLInputElement) =>
    saved.current && saved.current.base === el.defaultValue ? saved.current.value : el.defaultValue;
  const remember = (el: HTMLInputElement, value: string) => {
    saved.current = { base: el.defaultValue, value };
  };

  function pick(value: string) {
    const el = input.current!;
    setOpen(false);
    setActive(-1);
    if (onPick) {
      el.value = value;
      onPick(value);
      return;
    }
    // the native setter, so React-controlled fields and AutoForm both see an ordinary edit
    setValue(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    // picking is a decision, so an autosaving editor saves now instead of waiting for a pause or for you to leave
    if (el.form?.hasAttribute("data-autosave")) {
      remember(el, value);
      el.form.requestSubmit();
    }
  }
  function keys(e: KeyboardEvent<HTMLInputElement>) {
    if (shown && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const n = matches.length;
      setActive((i) => (e.key === "ArrowDown" ? (i + 1) % n : i <= 0 ? n - 1 : i - 1));
      return;
    }
    if (shown && e.key === "Enter" && active >= 0 && active < matches.length) {
      e.preventDefault();
      pick(matches[active]);
      return;
    }
    if (shown && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      setActive(-1);
      return;
    }
    // Enter with no choice highlighted saves what you typed, which is how a new category is made
    if (e.key === "Enter" && autosaving()) remember(e.currentTarget, e.currentTarget.value.trim());
    onKeyDown?.(e);
  }

  // Keep the list on screen: as wide as a phone allows, shifted left when the field sits in a right-hand column, and
  // above the field when the keyboard leaves too little room below. Set on the element directly so nothing re-renders.
  useLayoutEffect(() => {
    if (!shown) return;
    const place = () => {
      const el = input.current,
        ul = list.current,
        vw = document.documentElement.clientWidth;
      if (!el || !ul || !vw) return;
      const r = el.getBoundingClientRect(),
        vv = window.visualViewport,
        bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
      const width = Math.min(Math.max(r.width, 288), vw - 16);
      const left = Math.max(8 - r.left, Math.min(0, vw - 8 - r.left - width));
      const below = bottom - r.bottom - 12,
        room = r.top - 12;
      const up = above ? room >= 160 || room > below : below < 160 && room > below;
      Object.assign(ul.style, {
        left: `${left}px`,
        right: "auto",
        width: `${width}px`,
        maxHeight: `${Math.max(132, Math.min(320, up ? room : below))}px`,
        top: up ? "auto" : "100%",
        bottom: up ? "100%" : "auto",
      });
    };
    place();
    window.visualViewport?.addEventListener("resize", place);
    window.addEventListener("resize", place);
    return () => {
      window.visualViewport?.removeEventListener("resize", place);
      window.removeEventListener("resize", place);
    };
  }, [shown, above]);

  return (
    <span className="relative block min-w-0">
      <input
        ref={input}
        {...props}
        className={className}
        role="combobox"
        autoComplete="off"
        autoCapitalize="words"
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={`${id}-list`}
        aria-activedescendant={
          shown && active >= 0 && active < matches.length ? `${id}-${active}` : undefined
        }
        onFocus={(e) => {
          setQuery("");
          setOpen(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setOpen(false);
          setActive(-1);
          // Leaving an autosaving editor never saves a half-typed name as a new category: an existing one is saved in its
          // own spelling, an empty field clears the category, and anything else goes back to what was saved.
          const el = e.currentTarget;
          if (autosaving() && el.value.trim()) {
            const hit = known(el.value);
            if (hit) {
              setValue(el, hit);
              remember(el, hit);
            } else if (el.value.trim() !== lastSaved(el).trim()) setValue(el, lastSaved(el));
          }
          onBlur?.(e);
        }}
        onInput={(e) => {
          setQuery(e.currentTarget.value);
          setOpen(true);
          setActive(-1);
          // typing pauses don't autosave unless the text is already one of your categories
          if (autosaving() && !known(e.currentTarget.value)) e.stopPropagation();
          onInput?.(e);
        }}
        onKeyDown={keys}
      />
      {shown && (
        <ul
          ref={list}
          id={`${id}-list`}
          role="listbox"
          aria-label="Categories"
          className={`absolute left-0 z-40 bg-card-2 shadow-[0_0_0_1px_rgb(255_255_255/0.08),0_12px_32px_-8px_rgb(0_0_0/0.7)] w-full min-w-56 max-h-64 overflow-y-auto overscroll-contain rounded-lg p-1 ${above ? "bottom-full mb-1" : "top-full mt-1"}`}
        >
          {matches.map((m, i) => {
            const cut = m.indexOf(":");
            return (
              <li
                key={m}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === active}
                // Keep focus in the field so choosing doesn't count as leaving it first. iPhone Safari moves focus on the
                // mouse-compatible mousedown that follows a tap, so both are held, not only pointerdown.
                onPointerDown={(e) => e.preventDefault()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(m)}
                className={`flex min-h-11 cursor-pointer items-center rounded-md px-3 text-[15px] text-foreground lg:min-h-9 lg:text-sm ${i === active ? "bg-card-hover" : "hover:bg-card-hover active:bg-card-hover"}`}
              >
                <span className="min-w-0 truncate">
                  {cut > 0 && <span className="mr-1 text-muted">{m.slice(0, cut)}:</span>}
                  {cut > 0 ? m.slice(cut + 1) : m}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </span>
  );
}
