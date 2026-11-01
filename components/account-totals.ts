// Which balances add up into a group or grand total. Accounts known only by their activity (no bank balance), with an
// unknown balance, or with incomplete history are left out. A group with none left has no total (null), which the UI
// shows as "—" rather than a misleading $0. Shared by the sidebar, the phone account menu and Accounts.
type Balance = {
  balance_cents: number;
  balance_source?: string | null;
  balance_complete?: boolean | null;
};

export const knownBalance = (a: Balance) =>
  !(
    a.balance_complete === false ||
    a.balance_source === "activity" ||
    a.balance_source === "unknown"
  );
export function balanceTotal(accounts: Balance[]): number | null {
  const known = accounts.filter(knownBalance);
  return known.length ? known.reduce((sum, a) => sum + a.balance_cents, 0) : null;
}
export const NO_TOTAL_TITLE = "No account here has a known bank balance yet";

// "$1.3K", "$120", "-$2.5M". Written out by hand because Intl's compact notation differs between Node (server) and
// browsers ("$120.0" vs "$120"), which would fail hydration.
export function compactDollars(dollars: number): string {
  const abs = Math.abs(dollars),
    sign = dollars < 0 && Math.round(abs) > 0 ? "-" : "";
  if (Math.round(abs) < 1000) return `${sign}$${Math.round(abs)}`;
  const units = ["K", "M", "B"];
  let value = abs / 1000,
    i = 0;
  // one decimal place, moving up a unit when rounding reaches 1000 (999,960 is "$1M", not "$1000K")
  while (Math.round(value * 10) / 10 >= 1000 && i < units.length - 1) {
    value /= 1000;
    i++;
  }
  return `${sign}$${(Math.round(value * 10) / 10).toFixed(1).replace(/\.0$/, "")}${units[i]}`;
}
