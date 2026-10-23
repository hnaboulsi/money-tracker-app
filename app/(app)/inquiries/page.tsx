import { db, must } from "@/lib/supabase";
import { fmtDate, today } from "@/lib/money";
import { Form } from "@/components/form";
import { AutoForm } from "@/components/auto-form";
import { AddPanel } from "@/components/disclosure";
import { PageHeader } from "@/components/ui";
import { addInquiry, deleteInquiry, editInquiry } from "@/app/actions";

const BUREAUS = { experian: "Experian", equifax: "Equifax", transunion: "TransUnion" };

export default async function Inquiries() {
  const supabase = await db();
  const [rows, cards] = await Promise.all([
    supabase
      .from("inquiries")
      .select("*, cards(name)")
      .order("date", { ascending: false })
      .then(must),
    supabase.from("cards").select("id, name").order("name").then(must),
  ]);
  return (
    <div className="ui-page">
      <PageHeader
        title="Credit inquiries"
        actions={
          <AddPanel label="+ Add inquiry">
            <Form closeOnSuccess action={addInquiry} className="ui-form">
              <label className="label">
                Date
                <input name="date" type="date" required defaultValue={today()} className="input" />
              </label>
              <label className="label">
                Bureau
                <select name="bureau" className="input">
                  {Object.entries(BUREAUS).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <label className="label">
                Card
                <input
                  name="card_name"
                  list="inquiry-cards"
                  placeholder="Card or bank"
                  autoComplete="off"
                  className="input"
                />
              </label>
              <label className="label">
                Memo
                <input name="memo" placeholder="Approved, denied…" className="input" />
              </label>
              <datalist id="inquiry-cards">
                {cards.map((c) => (
                  <option key={c.id} value={c.name} />
                ))}
              </datalist>
              <button className="btn btn-primary">Add inquiry</button>
            </Form>
          </AddPanel>
        }
      />
      {!rows.length ? (
        <p className="empty">No inquiries yet.</p>
      ) : (
        <ul className="group-list text-sm">
          {rows.map((r) => (
            <li key={r.id}>
              <details>
                <summary className="ui-edit-row">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">
                      {r.cards?.name ?? (r.card_name || "—")}
                      {r.memo && <span className="text-muted"> · {r.memo}</span>}
                    </span>
                    <span className="block text-xs text-muted">
                      {fmtDate(r.date)} · {BUREAUS[r.bureau as keyof typeof BUREAUS] ?? r.bureau}
                    </span>
                  </span>
                </summary>
                <div className="ui-detail flex flex-col gap-3">
                  <AutoForm manual action={editInquiry} className="grid grid-cols-2 gap-2">
                    <input type="hidden" name="id" value={r.id} />
                    <label className="label">
                      Date
                      <input
                        name="date"
                        type="date"
                        required
                        defaultValue={r.date}
                        className="input"
                      />
                    </label>
                    <label className="label">
                      Bureau
                      <select name="bureau" defaultValue={r.bureau} className="input">
                        {Object.entries(BUREAUS).map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="label">
                      Linked card
                      <select name="card_id" defaultValue={r.card_id ?? ""} className="input">
                        <option value="">None</option>
                        {cards.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="label">
                      Card or bank name
                      <input name="card_name" defaultValue={r.card_name ?? ""} className="input" />
                    </label>
                    <label className="label col-span-2">
                      Memo
                      <input name="memo" defaultValue={r.memo} className="input" />
                    </label>
                  </AutoForm>
                  <Form action={deleteInquiry}>
                    <input type="hidden" name="id" value={r.id} />
                    <button className="btn-danger">Remove inquiry</button>
                  </Form>
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
