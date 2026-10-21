// Restrained swatches shared by the editor and deterministic defaults.
export const CARD_COLORS = [
  "#6BA5A5",
  "#BA926B",
  "#A38CBC",
  "#7B91B3",
  "#B39D69",
  "#718F7A",
  "#AE7F87",
  "#8C87AA",
  "#789CA8",
  "#A49A8B",
  "#85858E",
  "#B18A68",
] as const;
export const validCardColor = (value: string) => /^#[0-9a-f]{6}$/i.test(value);
export function defaultCardColor(name: string) {
  const hash = [...name.toLowerCase()].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  return CARD_COLORS[hash % CARD_COLORS.length];
}
