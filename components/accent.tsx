"use client";

import { createContext, useContext, useState, type CSSProperties, type ReactNode } from "react";
import { Check, Pipette, SunMoon } from "lucide-react";
import { ACCENT_COOKIE, accentPair, presets } from "@/lib/accent";

const Accent = createContext<{ value: string; choose: (value: string) => void }>({
  value: "auto",
  choose: () => {},
});

export function AccentProvider({ initial, children }: { initial: string; children: ReactNode }) {
  const [value, setValue] = useState(initial);
  function choose(next: string) {
    setValue(next);
    document.cookie = `${ACCENT_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
  }
  const color =
    value === "auto" ? "var(--account-accent, light-dark(#185CA2, #90C5FA))" : accentPair(value);
  return (
    <Accent.Provider value={{ value, choose }}>
      <div
        className="contents"
        style={{ "--accent": color, "--chart-ink": "var(--accent)" } as CSSProperties}
      >
        {children}
      </div>
    </Accent.Provider>
  );
}

export function AccentPicker() {
  const { value, choose } = useContext(Accent);
  const name =
    value === "auto"
      ? "Auto"
      : (Object.entries(presets).find(([, hex]) => value === hex)?.[0] ?? "Custom");
  return (
    <div className="px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="ui-row-title">Accent color</span>
        <span className="text-sm text-accent" aria-live="polite">
          {name === "Custom" ? value.toUpperCase() : name}
        </span>
      </div>
      <div className="accent-options" role="group" aria-label="Accent color">
        <button
          type="button"
          aria-label="Auto"
          title="Auto"
          aria-pressed={value === "auto"}
          onClick={() => choose("auto")}
        >
          <SunMoon size={20} />
        </button>
        {Object.entries(presets).map(([label, hex]) => (
          <button
            key={label}
            type="button"
            title={label}
            aria-label={label}
            aria-pressed={value === hex}
            onClick={() => choose(hex)}
          >
            <span style={{ background: accentPair(hex) }}>
              {value === hex && <Check size={16} strokeWidth={3} />}
            </span>
          </button>
        ))}
        <label title="Custom color" data-selected={name === "Custom"}>
          <Pipette size={19} />
          <input
            aria-label="Custom accent color"
            type="color"
            value={value === "auto" ? presets.Blue : value}
            onChange={(event) => choose(event.currentTarget.value)}
          />
        </label>
      </div>
      <p className="ui-caption">
        {value === "auto"
          ? "Auto matches the selected card in Transactions and Spending. Other views use blue."
          : "Adjusts for light and dark mode. Saved in this browser."}
      </p>
    </div>
  );
}
