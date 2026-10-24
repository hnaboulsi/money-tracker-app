import { must, type Db } from "./supabase";
import type { Json } from "./database.types";

// One owed IOU per person per purchase (ious_one_owed_per_purchase): say so in words instead of the constraint name.
export function dupIou<R extends { error: { message: string } | null }>(res: R): R {
  if (res.error?.message.includes("ious_one_owed_per_purchase"))
    res.error.message = "They already owe on this purchase; change that amount instead";
  return res;
}

// Writes the change-log row and applies the change in one database call; `fn` is the apply_* function for this kind of tool.
export async function logAndApply(
  db: Db,
  fn: string,
  tool: string,
  args: object,
  summary: string,
  before?: unknown,
) {
  const id = must(
    dupIou(
      await db.rpc("log_and_apply", {
        p_fn: fn,
        p_tool: tool,
        p_args: args as Json,
        p_summary: summary,
        p_before: (before ?? null) as Json,
      }),
    ),
  );
  return `Saved. ${summary} (change log ${id})`;
}
