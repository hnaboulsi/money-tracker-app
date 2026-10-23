"use client";
import { useEffect, useId, useRef, useState } from "react";
import { CARD_COLORS, defaultCardColor, validCardColor } from "@/lib/card-colors";

export function CardColor({ color, name }: { color?: string; name: string }) {
  const id = useId(),
    input = useRef<HTMLInputElement>(null);
  const initial = color ?? defaultCardColor(name);
  const [value, setValue] = useState(initial);
  const invalid = !validCardColor(value);
  useEffect(() => {
    const form = input.current?.form;
    const reset = () => setValue(initial);
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, [initial]);
  return (
    <fieldset className="card-color">
      <legend className="label">Card color</legend>
      <div className="card-color-swatches">
        {CARD_COLORS.map((hex) => (
          <label key={hex} title={hex}>
            <input
              type="radio"
              name={`preset-${id}`}
              aria-label={`Color ${hex}`}
              checked={value.toLowerCase() === hex.toLowerCase()}
              onChange={() => {
                // Native input events let the existing autosave form capture swatch edits, too.
                const el = input.current!;
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
                  el,
                  hex,
                );
                el.dispatchEvent(new Event("input", { bubbles: true }));
              }}
            />
            <span style={{ background: hex }} />
          </label>
        ))}
      </div>
      <label className="label" htmlFor={id}>
        Custom hex
      </label>
      <input
        ref={input}
        id={id}
        name="color"
        className="input"
        defaultValue={initial}
        required
        pattern="#[0-9a-fA-F]{6}"
        maxLength={7}
        spellCheck={false}
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-error` : undefined}
        onInput={(e) => setValue(e.currentTarget.value)}
      />
      {invalid && (
        <p id={`${id}-error`} role="alert" className="card-color-error">
          Enter a hex color such as #6C8FD0 (six hexadecimal digits).
        </p>
      )}
    </fieldset>
  );
}
