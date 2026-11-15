"use client";
import { useState, useTransition } from "react";
import { CategoryInput } from "@/components/category-input";
import { useRouter } from "next/navigation";
import { quickAdd, type QuickAdd } from "@/app/actions";

type Memo = { memo: string; amount_cents: number; category: string | null; account_id: string };

export function QuickAddForm(p: {
  accounts: { id: string; name: string }[];
  memos: Memo[];
  people: string[];
  defaultAccount: string;
  today: string;
}) {
  // controlled fields: a failed save keeps everything typed
  const [f, setF] = useState<QuickAdd>({
    memo: "",
    amount: "",
    income: false,
    date: p.today,
    account_id: p.defaultAccount,
  });
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  const set = (k: keyof QuickAdd, v: string | boolean) => setF((s) => ({ ...s, [k]: v }));

  function pickMemo(memo: string) {
    const m = p.memos.find((x) => x.memo === memo);
    setF((s) => ({
      ...s,
      memo,
      ...(m && !s.amount
        ? {
            amount: (Math.abs(m.amount_cents) / 100).toFixed(2),
            income: m.amount_cents > 0,
            category: m.category ?? "",
            account_id: p.accounts.some((a) => a.id === m.account_id) ? m.account_id : s.account_id,
          }
        : {}),
    }));
  }
  function save(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      try {
        const r = await quickAdd(f);
        if (r?.error) return setError(r.error);
        router.push("/");
      } catch {
        setError("Couldn't reach the server"); // no signal: keep the form as typed
      }
    });
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-3">
      <header className="ui-page-header">
        <h1>Add transaction</h1>
      </header>
      <input
        autoFocus
        required
        list="memos"
        value={f.memo}
        onChange={(e) => pickMemo(e.target.value)}
        placeholder="Memo"
        aria-label="Memo"
        className="input"
        autoComplete="off"
      />
      <datalist id="memos">
        {p.memos.map((m) => (
          <option key={m.memo} value={m.memo} />
        ))}
      </datalist>
      <div className="flex gap-2">
        <input
          required
          inputMode="decimal"
          value={f.amount}
          onChange={(e) => set("amount", e.target.value)}
          placeholder="0.00"
          aria-label="Amount"
          className="input text-lg"
        />
        <label className="btn shrink-0 gap-2">
          <input
            type="checkbox"
            checked={f.income}
            onChange={(e) => set("income", e.target.checked)}
          />{" "}
          Money in
        </label>
      </div>
      <input
        value={f.note ?? ""}
        onChange={(e) => set("note", e.target.value)}
        placeholder="Note (optional), e.g. lunch with Maya"
        aria-label="Note"
        className="input"
      />
      <div className="flex gap-2">
        <input
          type="date"
          value={f.date}
          onChange={(e) => set("date", e.target.value)}
          aria-label="Date"
          className="input"
        />
        <select
          value={f.account_id}
          onChange={(e) => set("account_id", e.target.value)}
          aria-label="Account"
          className="input"
        >
          {p.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>
      {more ? (
        <>
          <CategoryInput
            value={f.category ?? ""}
            onChange={(e) => set("category", e.target.value)}
            onPick={(v) => set("category", v)}
            placeholder="Category"
            aria-label="Category"
          />
          <div className="flex gap-2">
            <input
              list="people"
              value={f.person ?? ""}
              onChange={(e) => set("person", e.target.value)}
              placeholder="Person (owes me)"
              aria-label="Person who owes you"
              className="input"
            />
            <input
              inputMode="decimal"
              value={f.personAmount ?? ""}
              onChange={(e) => set("personAmount", e.target.value)}
              placeholder="Their share (½)"
              aria-label="Their share"
              className="input max-w-36"
            />
          </div>
          <datalist id="people">
            {p.people.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </>
      ) : (
        <button type="button" onClick={() => setMore(true)} className="ui-quiet-action self-start">
          + category or IOU
        </button>
      )}
      {error && (
        <p role="alert" className="text-sm text-rose-400">
          {error} — nothing was lost, tap Save to retry.
        </p>
      )}
      <button disabled={pending} className="btn btn-primary">
        {pending ? "Saving…" : "Save"}
      </button>
    </form>
  );
}
