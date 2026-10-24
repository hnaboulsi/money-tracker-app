import { z } from "zod";
import { must, type Db } from "./supabase";

const bulkShape = z.object({
  ids: z
    .array(z.string().uuid())
    .min(1)
    .max(200)
    .refine((xs) => new Set(xs).size === xs.length, "Select each transaction only once"),
  action: z.enum(["category", "tags", "delete"]),
  category: z.string().trim().max(200).optional(),
  tags: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
  tag_mode: z.enum(["add", "remove", "replace"]).default("add"),
  confirm_delete: z.boolean().default(false),
});
const checks =
  (confirmDelete: boolean) =>
  (
    a: Omit<z.infer<typeof bulkShape>, "confirm_delete"> & { confirm_delete?: boolean },
    ctx: z.RefinementCtx,
  ) => {
    if (a.action === "category" && a.category === undefined)
      ctx.addIssue({ code: "custom", message: "Choose a category", path: ["category"] });
    if (a.action === "tags" && (!a.tags || (!a.tags.length && a.tag_mode !== "replace")))
      ctx.addIssue({
        code: "custom",
        message: "Enter tags (Replace with none clears them)",
        path: ["tags"],
      });
    if (confirmDelete && a.action === "delete" && !a.confirm_delete)
      ctx.addIssue({ code: "custom", message: "Confirm deletion first", path: ["confirm_delete"] });
  };
export const bulkTransactionSchema = bulkShape.superRefine(checks(true));
export type BulkTransactionInput = z.input<typeof bulkTransactionSchema>;
export async function applyBulkTransactions(db: Db, input: BulkTransactionInput) {
  const a = bulkTransactionSchema.parse(input);
  try {
    return must(
      await db.rpc("bulk_transaction_action", {
        p_ids: a.ids,
        p_action: a.action,
        p_category: a.category,
        p_tags: a.tags,
        p_tag_mode: a.tag_mode,
        p_confirm_delete: a.confirm_delete,
      }),
    );
  } catch (e) {
    if ((e as Error).message.includes("foreign key"))
      throw new Error(
        "Nothing deleted. A selected transaction has IOUs, payments or refund links. Remove those links first.",
      );
    if ((e as Error).message.includes("transactions_tags_check"))
      throw new Error("Nothing changed. A transaction would have more than 20 tags.");
    throw e;
  }
}
