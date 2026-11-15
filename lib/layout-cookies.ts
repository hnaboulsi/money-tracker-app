// Cookies the app layout reads so its first frame matches what this browser remembers. They live outside the client
// components that write them so server code gets the strings themselves (a value imported from a "use client" module is
// only a client reference on the server).

// The account sidebar's collapsed preference: kept in localStorage and mirrored here, so the server can lay the sidebar
// out at its real width.
export const SIDEBAR_PREFERENCE = "money-sidebar-collapsed";
// How many "coming up" lines the ledger last showed, so its loading placeholder can hold their space on a fresh load.
export const LEDGER_BANNER = "money-ledger-banner";
/** The remembered line count, read defensively: anything odd counts as none, and it's capped at a sensible few. */
export const ledgerBannerLines = (value: string | undefined) =>
  Math.min(6, Math.max(0, Math.floor(Number(value)) || 0));
