import { validCardColor } from "./card-colors";

export const ACCENT_COOKIE = "money-accent";
export const presets = {
  Blue: "#2167b3",
  Teal: "#007b78",
  Violet: "#8157c4",
  Rose: "#b94777",
  Copper: "#ab571e",
};

export function accentPreference(value?: string) {
  return value && validCardColor(value) ? value.toLowerCase() : "auto";
}

// Preserve the hue, adjusting brightness only as far as needed for small labels
// on the darkest light control or the lightest dark selected control.
export function accentPair(hex: string) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  function tone(dark: boolean) {
    for (let step = 0; step <= 100; step++) {
      const channels = rgb.map((c) => Math.round(c + (((dark ? 255 : 0) - c) * step) / 100));
      const luminance = channels.reduce((sum, channel, i) => {
        const v = channel / 255;
        return (
          sum +
          [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
        );
      }, 0);
      if (dark ? luminance >= 0.49 : luminance <= 0.134)
        return "#" + channels.map((c) => c.toString(16).padStart(2, "0")).join("");
    }
    return dark ? "#ffffff" : "#000000";
  }
  return `light-dark(${tone(false)}, ${tone(true)})`;
}
