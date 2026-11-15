import { db, must } from "@/lib/supabase";
import { today } from "@/lib/money";
import { QuickAddForm } from "./quick-add";
import { Categories } from "@/components/categories";
import { PageHeader } from "@/components/ui";

export default async function Add() {
  const supabase = await db();
  const [accounts, recent, people] = await Promise.all([
    supabase.from("accounts").select("id, name").eq("hidden", false).order("name").then(must),
    supabase
      .from("transactions")
      .select("memo:display_name, amount_cents, category, account_id, source")
      .order("created_at", { ascending: false })
      .limit(500)
      .then(must),
    supabase.from("people").select("name").order("name").then(must),
  ]);
  if (!accounts.length)
    return (
      <div className="ui-page">
        <PageHeader title="Add transaction" />
        <p className="empty">Add an account first under More → Accounts & sync.</p>
      </div>
    );
  const lastManual = recent.find((r) => r.source === "manual")?.account_id;
  // newest row per memo, so picking a past memo copies its latest amount/category/account
  const memos = [...new Map(recent.toReversed().map((r) => [r.memo, r])).values()].reverse();
  return (
    <div className="ui-page">
      <Categories />
      <QuickAddForm
        accounts={accounts}
        memos={memos}
        people={people.map((p) => p.name)}
        defaultAccount={lastManual ?? accounts[0].id}
        today={today()}
      />
    </div>
  );
}
