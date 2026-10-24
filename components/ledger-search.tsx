"use client";
import { useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

// Filters as you type: rewrites ?q= (keeping the other filters) a moment after the last keystroke.
// The placeholder is a short hint that fits a phone; the label carries the full description for screen readers.
export function LedgerSearch({
  placeholder = "Search",
  label = placeholder,
}: {
  placeholder?: string;
  label?: string;
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const search = params.toString();
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    clearTimeout(timer.current);
    if (input.current) input.current.value = new URLSearchParams(search).get("q") ?? "";
    return () => clearTimeout(timer.current);
  }, [path, search]);
  // Replace (not push) the URL so typing doesn't fill the Back history, and keep the scroll position.
  const navigate = (q: string) => {
    const next = new URLSearchParams(params);
    if (q) next.set("q", q);
    else next.delete("q");
    next.delete("page");
    router.replace(`${path}${next.size ? `?${next}` : ""}`, { scroll: false });
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return (
    <input
      ref={input}
      type="search"
      defaultValue={params.get("q") ?? ""}
      placeholder={placeholder}
      aria-label={label}
      title={label}
      className="ui-search"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          clearTimeout(timer.current);
          e.currentTarget.value = "";
          navigate("");
        }
      }}
      onChange={(e) => {
        const q = e.target.value;
        clearTimeout(timer.current);
        timer.current = setTimeout(() => navigate(q), 250);
      }}
    />
  );
}

// Press N anywhere (outside a text field) to add a transaction.
export function AddShortcut() {
  const router = useRouter();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (
        e.key.toLowerCase() !== "n" ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        t.isContentEditable ||
        ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)
      )
        return;
      e.preventDefault();
      router.push("/add");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);
  return null;
}
