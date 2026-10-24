// Apply a checkbox or Shift-click to the current visible order; never select another page.
export function toggleTransactionSelection(
  selected: ReadonlySet<string>,
  visible: string[],
  id: string,
  anchor?: string,
  range = false,
) {
  const next = new Set([...selected].filter((x) => visible.includes(x)));
  const at = visible.indexOf(id),
    from = anchor ? visible.indexOf(anchor) : -1;
  if (at < 0) return next;
  const ids = range && from >= 0 ? visible.slice(Math.min(at, from), Math.max(at, from) + 1) : [id];
  const remove = next.has(id);
  for (const x of ids)
    if (remove) next.delete(x);
    else next.add(x);
  return next;
}
