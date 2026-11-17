// Accounts, investments and net worth, bank sync, and app settings.
import { z } from "zod";
import { holdingTotals } from "../investment-summary";
import { valueChange } from "../investments";
import { logAndApply } from "../log-apply";
import { addDays, today } from "../money";
import { firstPosted, loadNetWorth, loadNetWorthOn } from "../net-worth";
import { rangeDates } from "../net-worth-days";
import { runSync } from "../sync/run";
import { likeEscape, loadBalances, maybe, must, type Db } from "../supabase";
import { cents, day, dollars, id, name } from "./fields";
import { findAccount } from "./lookups";
import { defineTool, PartialFailure, READ, WRITE, WRITE_NOT_IDEMPOTENT } from "./tool";
import { defined, existingRow, need, saveRow, type Row } from "./writes";

export const accountTools = {
  get_net_worth: defineTool({
    description:
      "Net worth, or investment or single-account value: assets, liabilities, each account's balance on a date and how sure it is, and the value at each month's end. Same calculation as the Net worth and Investments pages. All money is integer cents; an unknown balance is null, not zero.",
    annotations: READ,
    input: z.object({
      date: day.optional().describe("Balances on this day; default today"),
      investments_only: z
        .boolean()
        .default(false)
        .describe("Only investment accounts, with holdings and unrealized gain"),
      account_id: id.optional().describe("Only this account"),
    }),
    async run(db, a) {
      const loaded = await loadNetWorth(db, await loadBalances(db)),
        { accounts, snapshots, historyAccounts } = loaded,
        asOf = today();
      const chosen = accounts.filter(
        (x) =>
          (!a.investments_only || x.kind === "investment") &&
          (!a.account_id || x.id === a.account_id),
      );
      if (a.account_id && !chosen.length) throw new Error("No such account");
      const ids = new Set(chosen.map((x) => x.id)),
        first = snapshots[0]?.date ?? asOf,
        day = a.date && a.date < asOf ? a.date : asOf;
      const usual = new Set([first, ...rangeDates("ALL", first, asOf)]);
      const every = await loadNetWorthOn(
        db,
        {
          ...loaded,
          snapshots: snapshots.filter((s) => ids.has(s.account_id)),
          historyAccounts: historyAccounts.filter((x) => ids.has(x.id)),
        },
        [...new Set([...usual, day])].sort(),
      );
      const known = every.filter(
        (p) => p.date === asOf || p.balances!.some((b) => b.value_cents != null),
      );
      const at = known.find((p) => p.date === day),
        points = known.filter((p) => usual.has(p.date));
      if (!at)
        throw new Error(
          points.length
            ? `No balances on or before ${a.date}; the first are from ${points[0].date}`
            : "No balances yet",
        );
      const opened = await firstPosted(
        at
          .balances!.filter(
            (b) =>
              b.value_cents &&
              points[0].balances!.some(
                (s) => s.account_id === b.account_id && s.value_cents == null,
              ),
          )
          .map((b) => b.account_id),
        db,
      );
      const names = new Map(accounts.map((x) => [x.id, x]));
      const values = (at.balances ?? []).map((b) => b.value_cents ?? 0);
      const holdings = a.investments_only
        ? must(
            await db
              .from("holdings")
              .select("*")
              .in(
                "account_id",
                chosen.map((x) => x.id!),
              )
              .order("market_value_cents", { ascending: false }),
          )
        : null;
      return {
        date: at.date,
        value_cents: at.value_cents,
        assets_cents: values.reduce((s, v) => s + Math.max(v, 0), 0),
        liabilities_cents: values.reduce((s, v) => s + Math.min(v, 0), 0),
        estimated: at.estimated,
        complete: at.complete,
        change_since_first_cents: valueChange(points[0], at, opened),
        first_date: points[0].date,
        balances: (at.balances ?? []).map((b) => ({
          account: names.get(b.account_id)?.name,
          kind: names.get(b.account_id)?.kind,
          hidden: names.get(b.account_id)?.hidden,
          ...b,
        })),
        month_ends: points
          .filter((p, i) => points[i + 1]?.date.slice(0, 7) !== p.date.slice(0, 7))
          .map((p) => ({ date: p.date, value_cents: p.value_cents, estimated: p.estimated })),
        ...(holdings ? { holdings, holding_totals: holdingTotals(holdings) } : {}),
      };
    },
  }),
  save_account: defineTool({
    description:
      "Add or edit an account: name, kind, last 4, hidden, bank-sync settings, or link a new bank feed.",
    annotations: WRITE_NOT_IDEMPOTENT,
    input: z.object({
      account: name.optional().describe("Existing account name; omit to create one"),
      name: name.optional().describe("New name; required to create"),
      kind: z
        .enum(["checking", "savings", "credit", "cash", "investment", "other"])
        .optional()
        .describe("Required to create"),
      last4: z
        .string()
        .regex(/^\d{4}$/)
        .nullable()
        .optional(),
      hidden: z.boolean().optional().describe("true hides a closed or unused account"),
      externally_paid: z
        .boolean()
        .optional()
        .describe("Purchases funded by others; keep own shares and cash paid separate"),
      sync_start: day.nullable().optional().describe("Only import bank rows from this date"),
      include_pending: z.boolean().optional().describe("Import pending transactions"),
      simplefin_id: z
        .string()
        .min(1)
        .optional()
        .describe(
          "Links a bank feed: an id from review_money sync.provider_accounts that no account uses yet",
        ),
    }),
    async run(db, { account, ...fields }) {
      const before = account
        ? (must(
            await db
              .from("accounts")
              .select("*")
              .eq("id", (await findAccount(db, account)).id)
              .single(),
          ) as unknown as Row)
        : null;
      if (!before) need(fields, "account", "name", "kind");
      const patch = defined(fields);
      if (patch.simplefin_id && before?.simplefin_id && before.simplefin_id !== patch.simplefin_id)
        throw new Error("That account is already linked to a bank feed");
      // same starting point as linking a feed in the app
      if (patch.simplefin_id && patch.sync_start === undefined && !before?.sync_start)
        patch.sync_start = addDays(today(), -44);
      return saveRow(
        db,
        "save_account",
        "accounts",
        `account ${before?.name ?? fields.name}`,
        before,
        patch,
      );
    },
  }),
  save_holding: defineTool({
    description:
      "Add or edit an investment position. Omitted fields stay unchanged; null clears a value.",
    annotations: WRITE_NOT_IDEMPOTENT,
    input: z.object({
      id: id.optional().describe("holdings.id; needed to change its ticker or account"),
      account: name
        .optional()
        .describe(
          "Investment account name. Without id, account + symbol finds the position or adds it",
        ),
      symbol: z.string().trim().min(1).optional(),
      description: z.string().optional().describe("Fund name"),
      shares: z.number().nonnegative().nullable().optional(),
      cost_basis: dollars.nonnegative().nullable().optional().describe("Dollars paid in total"),
      market_value: dollars.nonnegative().nullable().optional().describe("Dollars, current value"),
    }),
    async run(db, { id: rowId, account, symbol, description, shares, cost_basis, market_value }) {
      if (!rowId) need({ account, symbol }, "holding", "account", "symbol");
      const account_id = account ? (await findAccount(db, account)).id : undefined;
      const before = rowId
        ? await existingRow(db, "holdings", rowId)
        : (maybe(
            await db
              .from("holdings")
              .select("*")
              .eq("account_id", account_id!)
              .ilike("symbol", likeEscape(symbol!))
              .limit(1)
              .maybeSingle(),
          ) as unknown as Row | null);
      const all = defined({
        account_id,
        symbol: symbol?.toUpperCase(),
        description,
        shares,
        cost_basis_cents: cost_basis == null ? cost_basis : cents(cost_basis),
        market_value_cents: market_value == null ? market_value : cents(market_value),
      });
      // account and symbol are how a position is found, so only a real change to them counts as an edit
      const patch = before
        ? Object.fromEntries(
            Object.entries(all).filter(
              ([k, v]) => !["account_id", "symbol"].includes(k) || before[k] !== v,
            ),
          )
        : all;
      return saveRow(
        db,
        "save_holding",
        "holdings",
        `holding ${before?.symbol ?? all.symbol}`,
        before,
        patch,
        { updated_at: new Date().toISOString() },
      );
    },
  }),
  sync_now: defineTool({
    description:
      "Refresh bank data from SimpleFIN now (safe to repeat; one-minute minimum between syncs): every linked account, or just one. Returns new/matched counts.",
    annotations: WRITE_NOT_IDEMPOTENT,
    input: z.object({
      account: z.string().optional().describe("Account name; omit for all"),
    }),
    outlivesRequest: true,
    async run(db, { account }) {
      const { inserted, merged, error } = await runSync(db, {
        trigger: "mcp",
        ...(account ? { accountId: (await findAccount(db, account)).id } : {}),
      });
      const counts = `${inserted} new, ${merged} matched`;
      if (error) throw new PartialFailure(`${counts} — ${error}`);
      return counts;
    },
  }),
  resolve_sync_match: defineTool({
    description:
      "Resolve one open bank-sync overlap review: match its suggested statement transaction or explicitly keep both. Read review_money sync.match_reviews first. Never choose automatically.",
    annotations: WRITE,
    input: z.object({
      review_id: id,
      candidate_id: id
        .nullable()
        .describe(
          "Suggested statement transaction to match, or null to explicitly keep the bank row separate",
        ),
    }),
    async run(db, a) {
      return logAndApply(
        db,
        "apply_review_change",
        "resolve_sync_match",
        a,
        `Resolve bank-sync review ${a.review_id}: ${a.candidate_id ? `match ${a.candidate_id}` : "keep separate"}.`,
        await syncReview(db, a.review_id),
      );
    },
  }),
  dismiss_pending_sync_match: defineTool({
    description:
      "Dismiss an open pending bank-sync overlap review whose authorization disappeared. A later bank response can reopen it. Does not delete a transaction.",
    annotations: WRITE,
    input: z.object({ review_id: id }),
    async run(db, a) {
      return logAndApply(
        db,
        "apply_review_change",
        "dismiss_pending_sync_match",
        a,
        `Dismiss pending bank-sync review ${a.review_id}.`,
        await syncReview(db, a.review_id),
      );
    },
  }),
  update_settings: defineTool({
    description:
      "Change an app setting (also a toggle on the More page). refunds_in_purchase_month (default on) decides which month a linked refund or reimbursement reduces spending in. show_completed_followups (default off) expands the Done section of Expected refunds. Current values: query app_settings.",
    annotations: WRITE,
    input: z.object({
      show_completed_followups: z
        .boolean()
        .optional()
        .describe("Expand completed refunds and reimbursements by default"),
      refunds_in_purchase_month: z
        .boolean()
        .optional()
        .describe(
          "true: a linked refund/reimbursement counts in the month of the purchase it pays back; false: in the month it arrives",
        ),
    }),
    async run(db, a) {
      if (a.refunds_in_purchase_month === undefined && a.show_completed_followups === undefined)
        throw new Error("Nothing to change");
      const cur = maybe(
        await db
          .from("app_settings")
          .select("refunds_in_purchase_month, show_completed_followups")
          .maybeSingle(),
      );
      return logAndApply(
        db,
        "apply_setting_change",
        "update_settings",
        a,
        [
          a.refunds_in_purchase_month === undefined
            ? ""
            : `Count linked refunds and reimbursements in the ${a.refunds_in_purchase_month ? "purchase's month" : "month they arrive"}.`,
          a.show_completed_followups === undefined
            ? ""
            : `${a.show_completed_followups ? "Expand" : "Collapse"} completed refunds and reimbursements by default.`,
        ]
          .filter(Boolean)
          .join(" "),
        cur,
      );
    },
  }),
};

const syncReview = async (db: Db, reviewId: string) =>
  must(await db.from("sync_match_reviews").select("*").eq("id", reviewId).single());
