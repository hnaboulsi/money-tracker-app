"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { Result } from "@/components/form";
import { googleEnabled, safeNext } from "@/lib/auth";
import { db } from "@/lib/supabase";
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

// --- auth -------------------------------------------------------------------

export async function signOut() {
  await (await db()).auth.signOut();
  redirect("/login");
}

export async function signIn(fd: FormData): Promise<Result> {
  if (await googleEnabled()) return { error: "Use Continue with Google." };
  const { error } = await (
    await db()
  ).auth.signInWithPassword({ email: str(fd, "email"), password: str(fd, "password") });
  if (error) return { error: error.message };
  redirect(safeNext(str(fd, "next")));
}

export async function signInGoogle(fd: FormData): Promise<Result> {
  if (!(await googleEnabled())) return { error: "Google sign-in is not configured yet." };
  if (process.env.NODE_ENV === "production" && !process.env.APP_URL)
    throw new Error("APP_URL is not set. Set it to the public address of this app.");
  const h = await headers();
  const host = h.get("host");
  const origin =
    process.env.NODE_ENV === "production"
      ? process.env.APP_URL
      : `http://${host === "127.0.0.1:3000" ? host : "localhost:3000"}`;
  const callback = new URL("/auth/callback", origin);
  callback.searchParams.set("next", safeNext(str(fd, "next")));
  const { data, error } = await (
    await db()
  ).auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: callback.toString(), queryParams: { prompt: "select_account" } },
  });
  if (error || !data.url) return { error: error?.message ?? "Could not start Google sign-in." };
  redirect(data.url);
}
