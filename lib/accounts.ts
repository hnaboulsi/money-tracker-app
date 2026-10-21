// Sidebar/picker groups, in display order.
export const GROUPS = [
  ["Checking", ["checking"]],
  ["Savings", ["savings"]],
  ["Credit cards", ["credit"]],
  ["Investments", ["investment"]],
  ["Cash & other", ["cash", "other"]],
] as const;

export const groupAccounts = <A extends { kind: string; hidden?: boolean }>(accounts: A[]) => {
  const shown = accounts.filter((a) => !a.hidden);
  const groups: { label: string; key: string; accounts: A[]; hidden?: boolean }[] = GROUPS.map(
    ([label, kinds]) => ({
      label,
      key: kinds.join(","),
      accounts: shown.filter((a) => (kinds as readonly string[]).includes(a.kind)),
    }),
  );
  groups.push({
    label: "Hidden accounts",
    key: "hidden",
    accounts: accounts.filter((a) => a.hidden),
    hidden: true,
  });
  return groups.filter((g) => g.accounts.length);
};
