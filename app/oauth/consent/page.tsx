import { redirect } from "next/navigation";
import { db } from "@/lib/supabase";
import { oauthRedirectHost } from "@/lib/auth";
import { decideConsent } from "./actions";

// Supabase's OAuth server sends Claude/ChatGPT's sign-in here; the proxy has already required the owner's session.
export default async function Consent({ searchParams }: PageProps<"/oauth/consent">) {
  const { authorization_id: id } = (await searchParams) as { authorization_id?: string };
  if (!id) return <p className="p-6">Missing authorization_id.</p>;
  const { data, error } = await (await db()).auth.oauth.getAuthorizationDetails(id);
  if (error || !data)
    return (
      <p role="alert" className="p-6">
        {error?.message ?? "Authorization request not found or expired."}
      </p>
    );
  if ("redirect_url" in data) redirect(data.redirect_url); // already approved earlier
  // The client picks its own name, so the headline is where the access goes, not what it calls itself.
  const host = oauthRedirectHost(data.redirect_uri);
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 p-6">
      {host ? (
        <h1 className="text-xl font-semibold">Allow {host} to use your money data?</h1>
      ) : (
        <h1 role="alert" className="text-xl font-semibold text-rose-400">
          Unknown app. This request can&apos;t be allowed.
        </h1>
      )}
      <p className="text-sm text-muted">
        {host
          ? `It calls itself "${data.client.name || "unnamed"}". It will be able to read everything and make changes right away (each change is logged and deletes go to the Archive). It goes back to:`
          : `It calls itself "${data.client.name || "unnamed"}", but anyone can pick that name. It would send full access to your money data to an unrecognized address:`}
      </p>
      <code className="card break-all text-xs">{data.redirect_uri}</code>
      <form action={decideConsent} className="flex gap-2">
        <input type="hidden" name="id" value={id} />
        <button name="decision" value="deny" className={`btn flex-1 ${host ? "" : "btn-primary"}`}>
          Deny
        </button>
        {host && (
          <button name="decision" value="approve" className="btn btn-primary flex-1">
            Allow
          </button>
        )}
      </form>
    </main>
  );
}
