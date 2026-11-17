// Ways a save_* tool writes one row and records it in change_log. Writes that have an apply_* database function use
// logAndApply in lib/log-apply.ts instead.
import type { Json } from "../database.types";
import { fmt } from "../money";
import { maybe, must, type Db } from "../supabase";
import { cents } from "./fields";

export type Row = Record<string, string | number | boolean | null | undefined>;
export const defined = (o: object) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Row;

export function need<T extends object, K extends keyof T>(
  a: T,
  what: string,
  ...keys: K[]
): T & Required<Pick<T, K>> {
  const missing = keys.filter((k) => a[k] === undefined);
  if (missing.length) throw new Error(`A new ${what} needs ${missing.join(", ")}`);
  return a as T & Required<Pick<T, K>>;
}

export function addOnly(a: object, ...keys: string[]) {
  const set = keys.filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  if (set.length)
    throw new Error(
      `${set.join(", ")} can only be set when adding; delete this one and add it again`,
    );
}

// New rows need defaults; an edit sends only the fields the caller gave, so it cannot undo someone else's change.
export function changedFields(
  values: Record<string, unknown>,
  input: Record<string, unknown>,
  columns: Record<string, string> = {},
) {
  if (!input.id) return values;
  return Object.fromEntries(
    Object.entries(input)
      .filter(([, v]) => v !== undefined)
      .flatMap(([key, value]) => {
        const column = columns[key] ?? key;
        if (key === "add_transactions" || key === "remove_transactions") return [[key, value]];
        return column in values ? [[column, values[column]]] : [];
      }),
  );
}

// The log row is written first: one left "pending" means the outcome is unknown, not that nothing was saved.
export async function loggedWrite(
  db: Db,
  tool: string,
  args: object,
  summary: string,
  before: object | null,
  write: () => Promise<string | null>,
) {
  const log = must(
    await db
      .from("change_log")
      .insert({ tool, args: args as NonNullable<Json>, summary, before: before as never })
      .select("id")
      .single(),
  ).id;
  let result: string | null;
  try {
    result = await write();
  } catch (e) {
    const message = (e as Error).message;
    throw new Error(
      /abort|timeout|timed out|fetch failed|network/i.test(message)
        ? `${message}. It may have been saved: read the record before trying again.`
        : message,
    );
  }
  const { error } = await db
    .from("change_log")
    .update({ status: "applied", applied_at: new Date().toISOString(), result_id: result })
    .eq("id", log);
  return `Saved. ${summary} (change log ${log}${error ? ", which could not be marked complete" : ""})`;
}

// Adds or edits one row in one statement; an edit is refused if a field it changes was changed by someone else meanwhile.
export async function saveRow(
  db: Db,
  tool: string,
  table: "accounts" | "cards" | "holdings" | "followups" | "points_programs",
  label: string,
  before: Row | null,
  patch: Row,
  extra: Row = {},
) {
  if (!Object.keys(patch).length) throw new Error("Nothing to change");
  const show = (k: string, v: unknown) =>
    v == null || v === "" ? "none" : k.endsWith("_cents") ? fmt(v as number) : String(v);
  const changes = Object.entries(patch)
    .map(
      ([k, v]) =>
        `${k.replace(/_cents$/, "")} ${before ? `${show(k, before[k])} → ` : ""}${show(k, v)}`,
    )
    .join(", ");
  return loggedWrite(
    db,
    tool,
    { id: before?.id, ...patch },
    `${before ? "Edit" : "Add"} ${label}: ${changes}`,
    before,
    async () => {
      const row = { ...patch, ...extra };
      let q = before
        ? db
            .from(table)
            .update(row as never)
            .eq("id", before.id as string)
        : null;
      if (q)
        for (const k of Object.keys(patch))
          q =
            before![k] == null
              ? q.is(k as "id", null as never)
              : q.eq(k as "id", before![k] as never);
      const { data, error } = await (q ?? db.from(table).insert(row as never)).select("id");
      if (error)
        throw new Error(
          error.code === "23505" ? `That ${label} would duplicate an existing one` : error.message,
        );
      if (!data?.length) throw new Error("That record changed meanwhile; read it again");
      return data[0].id;
    },
  );
}

export async function existingRow(
  db: Db,
  table: "cards" | "holdings" | "followups",
  rowId: string,
) {
  const row = maybe(await db.from(table).select("*").eq("id", rowId).maybeSingle());
  if (!row) throw new Error("That record no longer exists");
  return row as unknown as Row;
}

const EDITABLE = {
  edit_credit_use: "travel_credit_uses",
  edit_benefit_use: "credit_uses",
  edit_inquiry: "inquiries",
  edit_person: "people",
  edit_iou: "ious",
} as const;

// `logged` is the name the edit gets in change_log. Omitted fields stay unchanged; null clears one.
export async function editRecord(
  db: Db,
  logged: keyof typeof EDITABLE,
  { id: rowId, ...fields }: { id: string } & Record<string, unknown>,
) {
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (key === "amount" || key === "avoidable_premium")
      patch[`${key}_cents`] = value == null ? null : cents(value as number);
    else patch[key] = value;
  }
  if (!Object.keys(patch).length) throw new Error("Nothing to change");
  const table = EDITABLE[logged];
  const current = maybe(await db.from(table).select("*").eq("id", rowId).maybeSingle());
  if (!current) throw new Error("That record no longer exists");
  const before = Object.fromEntries(
    Object.keys(patch).map((key) => [key, (current as Record<string, unknown>)[key]]),
  );
  const logId = must(
    await db.rpc("edit_record_now", {
      p_table: table,
      p_id: rowId,
      p_patch: patch as Json,
      p_before: before as Json,
    }),
  );
  return `Saved. Change log ${logId}.`;
}
