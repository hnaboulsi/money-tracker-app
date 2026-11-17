// Transactions and their categories.
import { z } from "zod";
import { allocationCents, prorateAllocations } from "../category-splits";
import { loadCategorySplits, saveCategorySplits } from "../category-split-store";
import type { Json } from "../database.types";
import { linkSuggestions } from "../link-suggest";
import { logAndApply } from "../log-apply";
import { fmt, today } from "../money";
import { loadBreakdown } from "../reimburse";
import { all, likeEscape, maybe, must, type Db } from "../supabase";
import { cents, day, dollars, id, name, note, toDollars } from "./fields";
import { findAccount, findRow, findTransaction, personLabel } from "./lookups";
import { ADD_NOT_IDEMPOTENT, defineTool, READ, WRITE } from "./tool";

const like = (s: string) => `%${likeEscape(s)}%`;

export const ledgerTools = {
  search_transactions: defineTool({
    description:
      "Find transactions by merchant/memo text, category (with subcategories), note, tag, account, signed dollar range, dates, uncategorized or flagged. Returns ids, whole transaction amounts in dollars, original category, category_allocations in integer cents, note, account, bank description, links. Use before editing.",
    annotations: READ,
    input: z.object({
      merchant: z
        .string()
        .optional()
        .describe("Text in the merchant/memo, bank description or note"),
      category: z
        .string()
        .optional()
        .describe(
          'Category, including its subcategories ("Food & Dining" matches "Food & Dining:Groceries")',
        ),
      uncategorized: z.boolean().optional(),
      note: z.string().optional().describe("Text in the owner's note"),
      account: z.string().optional().describe("Account name"),
      min_amount: dollars.optional().describe("Signed dollars; negative = money out"),
      max_amount: dollars.optional().describe("Signed dollars; negative = money out"),
      from: day.optional(),
      to: day.optional(),
      tag: z.string().optional().describe("Owner tag, exact label as shown"),
      include_transfers: z
        .boolean()
        .optional()
        .describe("Card payments and moves between own accounts are left out unless true"),
      limit: z.number().int().min(1).max(200).default(50),
    }),
    async run(db, a) {
      let q = (
        a.category
          ? db.rpc("transactions_in_category", {
              p_category: a.category,
              p_uncategorized: !!a.uncategorized,
            })
          : db.from(
              (a.uncategorized ? "uncategorized_transactions" : "transactions") as "transactions",
            )
      )
        .select(
          "id, date, memo, display_name, description, amount_cents, category, note, spending_type, refund_of, refund_kind, pending, tags, account_id",
        )
        .order("date", { ascending: false })
        .order("id")
        .limit(a.limit);
      if (a.merchant) q = q.ilike("search", like(a.merchant));
      if (a.note) q = q.ilike("note", like(a.note));

      if (a.account) q = q.eq("account_id", (await findAccount(db, a.account)).id);
      if (a.min_amount !== undefined) q = q.gte("amount_cents", cents(a.min_amount));
      if (a.max_amount !== undefined) q = q.lte("amount_cents", cents(a.max_amount));
      if (a.from) q = q.gte("date", a.from);
      if (a.to) q = q.lte("date", a.to);
      if (a.tag) q = q.contains("tags", [a.tag]);
      if (!a.include_transfers) q = q.neq("spending_type", "transfer");
      const rows = must(await q);
      const splits = await loadCategorySplits(
        db,
        rows.flatMap((r) => [r.id, ...(r.refund_of ? [r.refund_of] : [])]),
      );
      const accounts = rows.length
        ? must(
            await db
              .from("accounts")
              .select("id,name")
              .in("id", [...new Set(rows.map((r) => r.account_id))]),
          )
        : [];
      const names = new Map(accounts.map((a) => [a.id, a.name]));
      return rows.map(({ amount_cents, account_id, ...r }) => ({
        ...r,
        amount: toDollars(amount_cents),
        account: names.get(account_id),
        category_allocations: splits[r.id] ?? [],
        inherited_category_allocations:
          r.refund_of && !splits[r.id]
            ? prorateAllocations(splits[r.refund_of] ?? [], amount_cents)
            : [],
      }));
    },
  }),
  get_transaction: defineTool({
    description:
      "Everything about one transaction: bank description, note, original category, category_allocations (integer cents), inherited_category_allocations for linked refunds, money back linked to it (refunds, reimbursements, credits), what it pays back, IOUs and tags. When a linked reimbursement might overlap an open IOU, breakdown.projected is null and projected_min/projected_max give the possible range in dollars; the IOU is not automatically settled. Unlinked incoming money also gets link_suggestion: the purchase it most likely pays back by merchant match (apply it with edit_transactions refund_of + refund_kind; it is a guess, not proof).",
    annotations: READ,
    input: z.object({ id }),
    async run(db, a) {
      const t = maybe(
        await db
          .from("transactions")
          .select(
            "*, accounts(name), ious!ious_transaction_id_fkey(amount_cents, memo, pledge, people(name))",
          )
          .eq("id", a.id)
          .maybeSingle(),
      );
      if (!t) throw new Error(`No transaction ${a.id}`);
      const [refunds, linked, reimburses, paysBack, splits] = await Promise.all([
        db
          .from("transactions")
          .select("id, date, memo, display_name, amount_cents, refund_kind")
          .eq("refund_of", a.id)
          .then(must),
        db
          .from("reimbursement_links")
          .select(
            "amount_cents, transactions!reimbursement_links_deposit_id_fkey!inner(id, date, memo, display_name)",
          )
          .eq("purchase_id", a.id)
          .then(must),
        db
          .from("reimbursement_links")
          .select("purchase_id, amount_cents")
          .eq("deposit_id", a.id)
          .order("purchase_id")
          .then(must),
        t.refund_of
          ? db
              .from("transactions")
              .select("id, date, memo, display_name, amount_cents")
              .eq("id", t.refund_of)
              .maybeSingle()
              .then(maybe)
          : null,
        loadCategorySplits(db, [t.id, ...(t.refund_of ? [t.refund_of] : [])]),
      ]);
      const moneyBack = [
        ...refunds,
        ...linked.map((l) => ({
          ...(l.transactions as unknown as {
            id: string;
            date: string;
            memo: string;
            display_name: string;
          }),
          amount_cents: l.amount_cents,
          refund_kind: "reimbursement",
        })),
      ];
      const back = moneyBack.reduce((s, r) => s + r.amount_cents, 0);
      const repays = must(
        await db
          .from("ious")
          .select("amount_cents, transaction_id, people(name)")
          .eq("payment_id", a.id),
      );
      const b = t.amount_cents < 0 ? await loadBreakdown(db, [a.id]) : null;
      const link =
        t.amount_cents > 0 && !t.refund_of && !reimburses.length
          ? (await linkSuggestions(db, [t]))[t.id]
          : undefined;
      return {
        ...t,
        search: undefined,
        link_suggestion: link && { ...link, amount: toDollars(link.amount_cents) },
        category_allocations: splits[t.id] ?? [],
        inherited_category_allocations:
          t.refund_of && !splits[t.id]
            ? prorateAllocations(splits[t.refund_of] ?? [], t.amount_cents)
            : [],
        amount: toDollars(t.amount_cents),
        money_back: moneyBack.map((r) => ({
          ...r,
          amount: toDollars(r.amount_cents),
          kind: r.refund_kind ?? "refund",
        })),
        personal_net: t.amount_cents < 0 ? toDollars(t.amount_cents + back) : undefined,
        pays_back: paysBack,
        reimburses: reimburses.length
          ? reimburses.map((r) => ({
              purchase_id: r.purchase_id,
              amount: toDollars(r.amount_cents),
            }))
          : undefined,
        repays: repays.length
          ? repays.map((r) => ({
              purchase_id: r.transaction_id,
              amount: toDollars(-r.amount_cents),
              person: (r.people as unknown as { name: string } | null)?.name,
            }))
          : undefined,
        // dollars; actual = what it cost so far, projected = after expected credits and open IOUs arrive
        breakdown: b && {
          ...Object.fromEntries(
            Object.entries(b)
              .filter(([k]) => k !== "people")
              .map(([k, v]) => [k, typeof v === "number" ? toDollars(v) : v]),
          ),
          people: b.people.map((o) => ({
            person: o.person,
            owed: toDollars(o.owed_cents),
            repaid: toDollars(o.repaid_cents),
            status: o.status,
          })),
        },
      };
    },
  }),
  add_transaction: defineTool({
    description: "A new transaction (with optional IOUs).",
    annotations: ADD_NOT_IDEMPOTENT,
    input: z.object({
      account: z.string().describe("Account name"),
      amount: dollars.describe("Dollars; negative = money out, positive = money in"),
      memo: z
        .string()
        .min(1)
        .describe(
          'Merchant or payee name as it should appear in the list, e.g. "Walmart". What was bought goes in note.',
        ),
      date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe("YYYY-MM-DD, default today"),
      category: z.string().optional(),
      note: note
        .optional()
        .describe("Short note in the owner's voice, e.g. what was bought or who it was with"),
      ious: z
        .array(
          z.object({
            person: z.string(),
            amount: dollars.describe("Dollars; positive = they owe the owner"),
          }),
        )
        .optional(),
    }),
    async run(db, a) {
      const account = await findAccount(db, a.account);
      const ious = await Promise.all(
        (a.ious ?? []).map(
          async (i) => `  IOU: ${await personLabel(db, i.person)} owes ${fmt(cents(i.amount))}`,
        ),
      );
      const summary = [
        `Add transaction: ${a.memo} ${fmt(cents(a.amount))} on ${account.name}, ${a.date ?? "today"}${a.category ? `, category ${a.category}` : ""}${a.note ? `, note "${a.note}"` : ""}`,
        ...ious,
      ].join("\n");
      return logAndApply(
        db,
        "apply_record_change",
        "add_transaction",
        { ...a, date: a.date ?? today(), account_id: account.id },
        summary,
      );
    },
  }),
  edit_transactions: defineTool({
    description:
      "The one tool for changing transactions, one or up to 200 per call, applied atomically: note (all notes and item descriptions go here), category, spending_type, date, amount, account, tags (replace/add/remove), refund_of + refund_kind (link money back to the purchase it pays back; null unlinks), and rename_merchant (only when asked). Each transaction can get its own values. Search first. To delete, use delete_rows. For category allocations use set_transaction_splits; changing category preserves active splits.",
    annotations: WRITE,
    input: z.object({
      changes: z
        .array(
          z.object({
            id,
            note: note
              .optional()
              .describe(
                "Short note in the owner's voice: what was bought, who it was for, an order number, or why something was unusual. Empty string clears it.",
              ),
            category: z.string().max(200).optional().describe("Empty string clears it"),
            spending_type: z
              .enum(["auto", "expense", "income", "transfer"])
              .optional()
              .describe(
                "expense counts spending or spending credits; income/transfer never do. Personal Income classifies Automatic incoming money as income; other names do not infer income. Income and transfers stay outside spending",
              ),
            date: day.optional(),
            amount: dollars.optional().describe("Signed dollars: negative = money out"),
            account: z.string().optional().describe("Account name to move it to"),
            tags: z
              .array(z.string())
              .max(20)
              .optional()
              .describe("Replace all tags ([] clears them)"),
            add_tags: z.array(z.string()).max(20).optional(),
            remove_tags: z.array(z.string()).max(20).optional(),
            refund_of: id
              .nullable()
              .optional()
              .describe(
                "For money that came in: the purchase it pays back (any account). null unlinks. Personal spending on the purchase becomes the net.",
              ),
            refund_kind: z
              .enum(["reimbursement", "refund", "credit"])
              .optional()
              .describe(
                "With refund_of: reimbursement = money paid by an employer or institution, refund = merchant (including trade-ins), credit = card statement credit (it counts toward that card's value). Default refund.",
              ),
            reimburses: z
              .array(
                z.object({
                  purchase_id: id,
                  amount: dollars
                    .positive()
                    .describe("Positive dollars of this deposit that pay back that purchase"),
                }),
              )
              .max(50)
              .optional()
              .refine(
                (xs) => !xs || new Set(xs.map((x) => x.purchase_id)).size === xs.length,
                "Each purchase once",
              )
              .describe(
                "For a posted income deposit that also pays back purchases (e.g. a paycheck with employer reimbursements): the full list of purchases it pays back and how much each. The rest stays income. People can still owe the owner for the rest of the same purchase; that IOU is untouched, but money back plus their shares can't exceed the price. Replaces the current list; [] clears it. Keep the deposit's category Personal Income; don't use refund_of on it.",
              ),
            rename_merchant: name
              .optional()
              .describe(
                'Renames the merchant shown in the transaction list. ONLY when the user explicitly asks to rename the merchant. Never put item descriptions or notes here (e.g. "Bought soda"): those go in note.',
              ),
          }),
        )
        .min(1)
        .max(200)
        .refine((xs) => new Set(xs.map((x) => x.id)).size === xs.length, "Each transaction once"),
    }),
    async run(db, a) {
      const accounts = new Map<string, string>();
      const changes = [];
      for (const { rename_merchant, amount, account, reimburses, ...c } of a.changes) {
        const o: Record<string, unknown> = Object.fromEntries(
          Object.entries(c).filter(([, v]) => v !== undefined),
        );
        // the stored field is memo; the tool calls it rename_merchant so it is never mistaken for a note
        if (rename_merchant !== undefined) o.memo = rename_merchant;
        if (amount !== undefined) o.amount_cents = cents(amount);
        if (reimburses !== undefined)
          o.reimburses = reimburses.map((r) => ({
            purchase_id: r.purchase_id,
            amount_cents: cents(r.amount),
          }));
        if (account !== undefined) {
          if (!accounts.has(account)) accounts.set(account, (await findAccount(db, account)).id);
          o.account_id = accounts.get(account);
        }
        if (Object.keys(o).length === 1) throw new Error(`Nothing to change for ${o.id}`);
        changes.push(o);
      }
      const r = must(await db.rpc("edit_transactions_now", { p_changes: changes as Json })) as {
        updated: number;
        log: string;
      };
      return `Edited ${r.updated} transaction(s) (change log ${r.log}; undo_change reverses it).`;
    },
  }),
  undo_match: defineTool({
    description:
      "Split a manual entry back off the bank row it was merged with: your entry returns to its own date and the bank row becomes its own transaction.",
    annotations: WRITE,
    input: z.object({
      id: id.describe("A transaction where your manual entry was merged with the bank row"),
    }),
    async run(db, a) {
      const t = await findRow(db, "transactions", a.id, "transaction");
      if (!t.manual_date) throw new Error("This transaction was not merged");
      return logAndApply(
        db,
        "apply_repayment_change",
        "undo_match",
        a,
        `Unmerge ${t.memo} ${fmt(t.amount_cents)}: your entry back to ${t.manual_date}, bank row ${t.date} as its own transaction.`,
        t,
      );
    },
  }),
  set_transaction_splits: defineTool({
    description:
      "Create or replace category allocations on one posted spending transaction or credit. Positive dollar amounts must sum exactly to the absolute transaction amount. [] removes splits and restores its original single-category accounting. Preserves bank data and flags. Income, transfers, card payments and IOU payment evidence cannot be split. Linked refunds and repayments inherit purchase proportions unless the refund has its own split. Search/get_transaction return allocations in integer cents. Saves atomically and logs previous allocations.",
    annotations: WRITE,
    input: z.object({
      transaction_id: id,
      allocations: z
        .array(
          z.object({
            category: name,
            amount: dollars.positive().describe("Positive dollars, at most two decimal places"),
            description: z.string().max(2000).default(""),
          }),
        )
        .max(100)
        .refine((a) => a.length !== 1, "Use at least two allocations, or [] to remove the split"),
    }),
    async run(db, a) {
      const [t, splits] = await Promise.all([
        findTransaction(db, a.transaction_id),
        loadCategorySplits(db, [a.transaction_id]),
      ]);
      const result = await saveCategorySplits(
        db,
        t.id,
        a.allocations.map((x) => ({
          category: x.category,
          amount_cents: allocationCents(String(x.amount)),
          description: x.description,
        })),
        splits[t.id] ?? [],
        t.amount_cents,
      );
      return { saved: true, transaction_id: t.id, ...result };
    },
  }),
  list_categories: defineTool({
    description: "All categories in use (with transaction counts). Reuse these names.",
    annotations: READ,
    input: z.object({}),
    async run(db) {
      const rows = await all((from, to) =>
        db
          .from("category_counts")
          .select("category, n")
          .order("n", { ascending: false })
          .order("category")
          .range(from, to),
      );
      return rows.map((r) => ({ name: r.category, transactions: r.n }));
    },
  }),
  rename_category: defineTool({
    description:
      "Rename a category everywhere: transactions, subcategories (Old:Sub -> New:Sub). Refuses if the new name exists; use merge_categories.",
    annotations: WRITE,
    input: z.object({ from: name, to: name }),
    async run(db, a) {
      const since = justNow();
      const saved = await logAndApply(
        db,
        "apply_tracker_change",
        "rename_category",
        { ...a, merge: false },
        `Rename category "${a.from}" to "${a.to}" (with its subcategories).`,
      );
      return saved + (await undoIds(db, since));
    },
  }),
  merge_categories: defineTool({
    description: "Merge categories into one (with their subcategories).",
    annotations: WRITE,
    input: z.object({ from: z.array(name).min(1).max(20), into: name }),
    async run(db, a) {
      const since = justNow();
      must(await db.rpc("merge_categories_now", { p_sources: a.from, p_target: a.into }));
      return `Merged ${a.from.join(", ")} into ${a.into}.${await undoIds(db, since)}`;
    },
  }),
};

// The margin allows for a database clock that runs behind this server's.
const justNow = () => new Date(Date.now() - 5000).toISOString();
// Renames and merges log the transactions they moved as separate entries, which undo_change can reverse.
async function undoIds(db: Db, since: string) {
  const ids = must(
    await db
      .from("change_log")
      .select("id")
      .eq("tool", "category_move")
      .gte("created_at", since)
      .order("created_at"),
  ).map((r) => r.id);
  return ids.length
    ? ` undo_change id(s) for the moved transactions: ${ids.join(", ")} (restores transaction categories only).`
    : "";
}
