import { NextResponse } from "next/server";
import { db } from "@/lib/supabase";
import { safeNext } from "@/lib/auth";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const supabase = await db();
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const { data } = await supabase.auth.getUser();
      if (data.user?.id === process.env.OWNER_ID)
        return NextResponse.redirect(new URL(safeNext(url.searchParams.get("next")), url.origin));
      await supabase.auth.signOut();
      return NextResponse.redirect(new URL("/login?denied=1", url.origin));
    }
  }
  return NextResponse.redirect(new URL("/login?error=google", url.origin));
}
