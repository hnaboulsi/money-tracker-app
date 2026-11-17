"use server";
import { redirect } from "next/navigation";
import { db } from "@/lib/supabase";
import { oauthRedirectHost } from "@/lib/auth";

export async function decideConsent(fd: FormData) {
  const id = String(fd.get("id"));
  const oauth = (await db()).auth.oauth;
  const approve = fd.get("decision") === "approve";
  if (approve) {
    // Checked here as well as on the page: a server action can be called without the page.
    const details = await oauth.getAuthorizationDetails(id);
    if (
      !details.data ||
      !("redirect_uri" in details.data) ||
      !oauthRedirectHost(details.data.redirect_uri)
    )
      throw new Error("This app's address is not allowed");
  }
  const { data, error } = approve
    ? await oauth.approveAuthorization(id, { skipBrowserRedirect: true })
    : await oauth.denyAuthorization(id, { skipBrowserRedirect: true });
  if (error || !data) throw new Error(error?.message ?? "Consent failed");
  redirect(data.redirect_url);
}
