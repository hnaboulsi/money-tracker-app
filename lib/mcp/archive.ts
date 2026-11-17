// Deleting rows into the Archive, restoring them, and undoing logged edits.
import { z } from "zod";
import { applyBulkTransactions } from "../bulk-transactions";
import { logAndApply } from "../log-apply";
import { fmt } from "../money";
import { maybe, must, type Db } from "../supabase";
import { id } from "./fields";
import { findRow } from "./lookups";
import { defineTool, WRITE, WRITE_NOT_IDEMPOTENT } from "./tool";

// Tables the database deletes from with no steps of their own.
const PLAIN_TABLES = [
  "ious",
  "people",
  "holdings",
  "cards",
  "inquiries",
  "points_programs",
  "followups",
  "card_statements",
  "card_payments",
  "flights",
  "subscriptions",
  "card_credits",
  "credit_uses",
] as const;
const DELETABLE = [
  "transactions",
  "ious",
  "people",
  "holdings",
  "cards",
  "card_credits",
  "credit_uses",
  "travel_credits",
  "travel_credit_uses",
  "inquiries",
  "points_programs",
  "followups",
  "card_statements",
  "card_payments",
  "flights",
  "trips",
  "trip_items",
  "subscriptions",
  "accounts",
] as const;

export const archiveTools = {
  delete_rows: defineTool({
    description:
      "Delete rows by id. They go to the Archive (restore_archived). Several ids only for transactions, which are refused while they have IOUs, payments or refund links. Deleting a trip keeps its flights; deleting a credit removes its uses; an account must have no transactions (otherwise hide it with save_account). Deleting payment tracking does not cancel a bank payment.",
    annotations: WRITE_NOT_IDEMPOTENT,
    input: z
      .object({
        table: z.enum(DELETABLE),
        ids: z
          .array(id)
          .min(1)
          .max(200)
          .refine((xs) => new Set(xs).size === xs.length, "Each row once"),
        confirmed_count: z
          .number()
          .int()
          .optional()
          .describe("For more than 10: the number of ids, after the owner saw the list and agreed"),
      })
      .refine(
        (a) => a.table === "transactions" || a.ids.length === 1,
        "Only transactions can be deleted several at a time",
      ),
    async run(db, { table, ids, confirmed_count }) {
      if (ids.length > 10 && confirmed_count !== ids.length)
        throw new Error(
          `Deleting ${ids.length} transactions needs the owner's OK: show them the list, then call again with confirmed_count: ${ids.length}.`,
        );
      if (table === "transactions")
        return `Deleted ${await applyBulkTransactions(db, { ids, action: "delete", confirm_delete: true })} transaction(s) into the Archive.`;
      try {
        return await deleteRow(db, table, ids[0]);
      } catch (e) {
        if ((e as Error).message.includes("foreign key"))
          throw new Error("This item still has linked records. Remove or reassign them first.");
        throw e;
      }
    },
  }),
  restore_archived: defineTool({
    description:
      "Restoring a deleted row from the archive (find it with query: select * from archive order by archived_at desc).",
    annotations: WRITE_NOT_IDEMPOTENT,
    input: z.object({
      archive_id: id.describe("archive.id of the deleted row"),
    }),
    async run(db, a) {
      const r = maybe(
        await db
          .from("archive")
          .select("table_name, row, archived_at")
          .eq("id", a.archive_id)
          .maybeSingle(),
      );
      if (!r) throw new Error(`No archived row ${a.archive_id}`);
      return logAndApply(
        db,
        "apply_record_change",
        "restore_archived",
        a,
        `Restore into ${r.table_name} (deleted ${r.archived_at.slice(0, 10)}): ${describe(r.row as Record<string, unknown>)}`,
      );
    },
  }),
  undo_change: defineTool({
    description:
      "Reverse a safely undoable transaction edit by its change-log id (returned by writes; also in change_log: select id, tool, summary, created_at from change_log where status = 'applied' order by created_at desc). Supports edit_transactions entries and the category moves that rename_category and merge_categories report, using their verified before/after field values. Other logged writes may be audit-only and will be refused when their applied values cannot be established. Restore deletions through restore_archived. An undo is logged and can itself be undone.",
    annotations: WRITE,
    input: z.object({ change_id: id }),
    async run(db, { change_id }) {
      const n = must(await db.rpc("undo_logged_change", { p_id: change_id }));
      return `Undid the change on ${n} transaction(s).`;
    },
  }),
};

async function deleteRow(
  db: Db,
  table: Exclude<(typeof DELETABLE)[number], "transactions">,
  rowId: string,
) {
  const walletDelete = (tool: string, summary: string, before: object) =>
    logAndApply(
      db,
      "apply_wallet_change",
      tool,
      { id: rowId },
      `${summary} (restorable from the archive)`,
      before,
    );
  switch (table) {
    case "travel_credits": {
      const row = await findRow(db, table, rowId, "travel credit");
      return walletDelete(
        "delete_travel_credit",
        `Delete ${row.issuer} credit ${fmt(row.amount_cents)} and its uses`,
        row,
      );
    }
    case "travel_credit_uses": {
      const row = await findRow(db, table, rowId, "credit use");
      return walletDelete("delete_credit_use", `Remove a ${fmt(row.amount_cents)} credit use`, row);
    }
    case "trips": {
      const row = await findRow(db, table, rowId, "trip");
      return walletDelete(
        "delete_trip",
        `Delete trip ${row.name} and its itinerary items; its flights stay in the flight log`,
        row,
      );
    }
    case "trip_items": {
      const row = await findRow(db, table, rowId, "itinerary item");
      return walletDelete("delete_trip_item", `Delete ${row.kind} "${row.title}"`, row);
    }
    case "accounts": {
      const account = maybe(await db.from("accounts").select("name").eq("id", rowId).maybeSingle());
      if (!account) throw new Error(`No accounts row ${rowId}`);
      return logAndApply(
        db,
        "apply_removal",
        "remove_item",
        { kind: "account", name: account.name },
        `Remove account "${account.name}".`,
      );
    }
    default:
      return deletePlainRow(db, plainRow.parse({ table, id: rowId }));
  }
}

export const plainRow = z.object({ table: z.enum(PLAIN_TABLES), id });
async function deletePlainRow(db: Db, a: z.infer<typeof plainRow>) {
  const row = maybe(await db.from(a.table).select("*").eq("id", a.id).maybeSingle());
  if (!row) throw new Error(`No ${a.table} row ${a.id}`);
  const tracking = a.table === "card_payments" || a.table === "card_statements";
  return logAndApply(
    db,
    "apply_record_change",
    "delete_row",
    a,
    `Delete from ${a.table}: ${describe(row)}. It goes to the archive and can be restored.${tracking ? " This removes tracking only; it does not cancel a scheduled bank payment." : ""}`,
    row,
  );
}

// The fields that identify a row to the owner, whatever its table.
const describe = (r: Record<string, unknown>) =>
  [
    "date",
    "name",
    "memo",
    "note",
    "symbol",
    "amount_cents",
    "points",
    "account_id",
    "closes_on",
    "due_on",
    "balance_cents",
    "interval",
    "scheduled_on",
    "statement_id",
    "scheduled",
    "card_transaction_id",
    "bank_transaction_id",
  ]
    .filter((k) => r[k] != null && r[k] !== "")
    .map((k) => `${k}: ${k.endsWith("_cents") ? fmt(r[k] as number) : r[k]}`)
    .join(", ");
