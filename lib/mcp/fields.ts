// Input fields shared by the tools.
import { z } from "zod";
import { toCents } from "../money";

export const id = z.string().uuid();
export const day = z.iso.date();
export const name = z.string().trim().min(1).max(200);
export const text = z.string().max(2000);

// Kept short because the owner reads these. A longer note already stored is only checked when it is rewritten.
export const note = z
  .string()
  .max(
    300,
    "Notes are limited to 300 characters. Keep only what the owner will want later: what it was, who for, an order number, or why something was unusual.",
  );

// Signed dollars in whole cents, small enough to stay exact as integer cents.
export const dollars = z
  .number()
  .finite()
  .refine((v) => {
    try {
      return /^-?\d+(\.\d{1,2})?$/.test(String(v)) && Number.isSafeInteger(toCents(String(v)));
    } catch {
      return false;
    }
  }, "Use whole cents");

export const cents = (amount: number) => toCents(String(amount));
export const toDollars = (amount_cents: number) => Math.round(amount_cents) / 100;
