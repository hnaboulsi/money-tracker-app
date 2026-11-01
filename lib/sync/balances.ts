import type { Database } from "../database.types";
import { dateIn, toCents } from "../money";
import { must } from "../supabase";
import type { LinkedAccount, SyncContext } from "./context";
import type { ProviderAccount, ProviderHolding } from "./fetch";

export type BalanceDrift = {
  account_id: string;
  name: string;
  reported_cents: number;
  ledger_cents: number;
  difference_cents: number;
};
type LedgerBalance = Database["public"]["Functions"]["ledger_balances"]["Returns"][number];

// Returns whether the bank sent a balance that is at least as recent as the stored one.
export async function saveBalance(
  ctx: SyncContext,
  acct: LinkedAccount,
  provider: ProviderAccount,
) {
  if (provider.balance == null || provider.balance === "") return false;
  const reading = new Date(1000 * (provider["balance-date"] || Date.now() / 1000));
  // A delayed response must not roll back the current balance or overwrite a newer same-day snapshot.
  if (acct.balance_at && reading.getTime() < Date.parse(acct.balance_at)) return false;
  const cents = toCents(provider.balance) * (acct.flip_balance ? -1 : 1);
  await ctx.checkpoint();
  must(
    await ctx.db
      .from("accounts")
      .update({ balance_cents: cents, balance_at: reading.toISOString() })
      .eq("id", acct.id)
      .abortSignal(ctx.signal),
  );
  await ctx.checkpoint();
  must(
    await ctx.db
      .from("investment_snapshots")
      .upsert(
        {
          account_id: acct.id,
          date: dateIn(reading),
          value_cents: cents,
          fetched_at: new Date().toISOString(),
          source: "simplefin",
          estimated: false,
        },
        { onConflict: "account_id,date" },
      )
      .abortSignal(ctx.signal),
  );
  return true;
}

// Some issuers report a card in credit as a negative balance; an exact negative of the ledger means that.
export function compareBalance(
  kind: string | null,
  reported: number,
  ledgers: number[],
  pending: number,
) {
  const ok = ledgers.some((l) => l === reported || l + pending === reported);
  if (ok) return { status: "ok" as const };
  if (kind === "credit" && reported < 0 && ledgers.some((l) => l === -reported))
    return { status: "sign" as const, corrected: -reported };
  const latest = ledgers[ledgers.length - 1] ?? 0;
  return { status: "drift" as const, difference: reported - latest, ledger: latest };
}

// Compares each reported balance with the app's own ledger over the last week, since banks can lag a few days.
// Corrects a reversed sign and returns the differences it cannot explain.
export async function checkBalances(
  ctx: SyncContext,
  accounts: LinkedAccount[],
): Promise<BalanceDrift[]> {
  const drift: BalanceDrift[] = [];
  if (!accounts.length) return drift;
  const ids = accounts.map((a) => a.id);
  const current = must(
    await ctx.db
      .from("accounts")
      .select("id, balance_cents, balance_at")
      .in("id", ids)
      .abortSignal(ctx.signal),
  );
  const ledgers = must(
    await ctx.db.rpc("ledger_balances", { p_accounts: ids, p_days: 7 }).abortSignal(ctx.signal),
  );
  for (const acct of accounts) {
    const balance = current.find((c) => c.id === acct.id);
    if (balance?.balance_cents == null) continue;
    const reported = Number(balance.balance_cents);
    const date = balance.balance_at ? dateIn(new Date(balance.balance_at)) : "";
    const ledger = ledgers
      .filter((r) => r.account_id === acct.id)
      .sort((a, b) => a.through.localeCompare(b.through));
    const result = compareWithLedger(acct, reported, date, ledger);
    if (result.status === "sign")
      await correctSign(ctx, acct.id, { reported, corrected: result.corrected, date });
    else if (result.status === "drift")
      drift.push({
        account_id: acct.id,
        name: acct.name || acct.id,
        reported_cents: reported,
        ledger_cents: result.ledger,
        difference_cents: result.difference,
      });
  }
  return drift;
}

function compareWithLedger(
  acct: LinkedAccount,
  reported: number,
  date: string,
  ledger: LedgerBalance[],
) {
  const pending = Number(ledger[0]?.pending_cents ?? 0);
  // A flipped feed can report debt as a credit. Confirm the reversal against the bank's own balance date.
  const flippedDebt =
    acct.kind === "credit" &&
    acct.flip_balance &&
    reported > 0 &&
    ledger.some(
      (r) =>
        r.through === date &&
        Number(r.ledger_cents) === -reported &&
        Number(r.ledger_cents) + pending !== reported,
    );
  if (flippedDebt) return { status: "sign" as const, corrected: -reported };
  return compareBalance(
    acct.kind,
    reported,
    ledger.map((r) => Number(r.ledger_cents)),
    pending,
  );
}

async function correctSign(
  ctx: SyncContext,
  accountId: string,
  balance: { reported: number; corrected: number; date: string },
) {
  await ctx.checkpoint();
  must(
    await ctx.db
      .from("accounts")
      .update({ balance_cents: balance.corrected })
      .eq("id", accountId)
      .eq("balance_cents", balance.reported)
      .abortSignal(ctx.signal),
  );
  must(
    await ctx.db
      .from("investment_snapshots")
      .update({ value_cents: balance.corrected })
      .eq("account_id", accountId)
      .eq("source", "simplefin")
      .eq("value_cents", balance.reported)
      .eq("date", balance.date)
      .abortSignal(ctx.signal),
  );
}

const symbolKey = (symbol?: string | null) => symbol?.trim().toUpperCase();
const optionalCents = (s?: string) => (s == null || s === "" ? undefined : toCents(s));

// Holdings are a snapshot: save what the feed reports and drop SimpleFIN positions it no longer lists.
export async function syncHoldings(
  ctx: SyncContext,
  accountId: string,
  holdings: ProviderHolding[],
) {
  // An empty list is more often a brokerage error than a sold-out account, and deleting would lose typed cost basis.
  if (!holdings.length) return 0;
  const current = must(
    await ctx.db
      .from("holdings")
      .select("id, source_id, symbol")
      .eq("account_id", accountId)
      .eq("source", "simplefin")
      .abortSignal(ctx.signal),
  );
  const manual = must(
    await ctx.db
      .from("holdings")
      .select("id, symbol")
      .eq("account_id", accountId)
      .eq("source", "manual")
      .abortSignal(ctx.signal),
  );
  const incoming = new Set(holdings.map((h) => h.id));
  const byId = new Map(current.map((h) => [h.source_id, h.id]));
  const bySymbol = uniqueSymbols(
    [...manual, ...current.filter((h) => h.source_id && !incoming.has(h.source_id))],
    holdings,
  );
  const retained = new Set<string>();
  for (const h of holdings) {
    const id = byId.get(h.id) ?? bySymbol.get(symbolKey(h.symbol) ?? "");
    await saveHolding(ctx, accountId, h, id);
    if (id) retained.add(id);
  }
  const removed = current.filter((row) => !retained.has(row.id)).map((row) => row.id);
  if (removed.length) {
    await ctx.checkpoint();
    must(await ctx.db.from("holdings").delete().in("id", removed).abortSignal(ctx.signal));
  }
  return holdings.length;
}

// Provider IDs can change. Reuse a stored position only when its symbol appears once on both sides.
function uniqueSymbols(stored: { id: string; symbol: string }[], holdings: ProviderHolding[]) {
  const unique = new Map<string, string | null>();
  for (const row of stored) {
    const key = symbolKey(row.symbol);
    if (key) unique.set(key, unique.has(key) ? null : row.id);
  }
  const seen = new Set<string>();
  for (const h of holdings) {
    const key = symbolKey(h.symbol);
    if (!key) continue;
    if (seen.has(key)) unique.delete(key);
    seen.add(key);
  }
  return unique;
}

async function saveHolding(
  ctx: SyncContext,
  accountId: string,
  h: ProviderHolding,
  id: string | null | undefined,
) {
  // Leave out blank values so a cost basis typed by hand survives when the brokerage omits it.
  const reported = Object.fromEntries(
    Object.entries({
      symbol: h.symbol?.trim(),
      description: h.description?.trim(),
      shares: h.shares === "" ? undefined : h.shares,
      // Brokerages send 0 for "not reported"; never store it as a real cost basis.
      cost_basis_cents: optionalCents(h.cost_basis) || undefined,
      market_value_cents: optionalCents(h.market_value),
    }).filter(([, v]) => v !== undefined),
  );
  const fields = { ...reported, source: "simplefin", source_id: h.id };
  await ctx.checkpoint();
  if (id)
    must(
      await ctx.db
        .from("holdings")
        .update({ ...fields, updated_at: new Date().toISOString() })
        .eq("id", id)
        .abortSignal(ctx.signal),
    );
  else
    must(
      await ctx.db
        .from("holdings")
        .insert({ ...fields, account_id: accountId })
        .abortSignal(ctx.signal),
    );
}
