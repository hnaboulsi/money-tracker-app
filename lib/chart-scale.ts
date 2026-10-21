// Round grid intervals. Spending includes zero so bars have a baseline; a value line leaves it out so changes stay visible.
export function spendingScale(values: number[], includeZero = true) {
  const low = Math.min(...(includeZero ? [0] : []), ...values),
    high = Math.max(...(includeZero ? [0] : []), ...values);
  const rough = Math.max(high - low, 10000) / 4; // at least a $100 range, so an empty chart reads $0–$100, not $0–$0.50
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 5, 10].find((n) => n * power >= rough) ?? 10) * power;
  const min = Math.floor(low / step) * step,
    max = Math.max(Math.ceil(high / step) * step, min + step);
  const ticks = Array.from(
    { length: Math.round((max - min) / step) + 1 },
    (_, i) => min + i * step,
  );
  return { min, max, ticks };
}

// Axis labels: whole dollars unless the step needs cents, compact once values reach $100k.
export function tickLabel(value: number, ticks: number[], max: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: ticks.length > 1 && (ticks[1] - ticks[0]) % 100 !== 0 ? 2 : 0,
    notation: Math.abs(max) >= 10000000 ? "compact" : "standard",
  }).format(value / 100);
}
