"use client";
import { balanceTotal, NO_TOTAL_TITLE } from "./account-totals";
import { useState } from "react";
import Link from "next/link";
import { fmt } from "@/lib/money";
import { groupAccounts } from "@/lib/accounts";
import { AddPanel } from "@/components/disclosure";
import { Form } from "@/components/form";
import { AutoForm } from "@/components/auto-form";
import { removeAccount, saveAccount } from "@/app/actions";

type ManagedAccount = {
  id: string;
  name: string;
  kind: string;
  last4: string | null;
  sync_start: string | null;
  include_pending: boolean;
  hidden: boolean;
  externally_paid?: boolean;
  simplefin_id: string | null;
  balance_cents: number;
  balance_source?: string | null;
  balance_complete?: boolean | null;
  balance_estimated?: boolean | null;
};
const KINDS = ["checking", "savings", "credit", "cash", "investment", "other"];

// Built for a long account list: search, one compact row each, grouped by type with folding groups; the edit form opens only for the row you tap.
export function AccountsManager({
  accounts,
  frequent,
}: {
  accounts: ManagedAccount[];
  frequent: string[];
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const match = (a: ManagedAccount) =>
    !q || `${a.name} ${a.last4 ?? ""} ${a.kind}`.toLowerCase().includes(q.toLowerCase());
  const shown = accounts.filter(match);
  const groups = [
    ...(q
      ? []
      : [
          {
            label: "Frequently used",
            accounts: frequent
              .map((id) => accounts.find((a) => a.id === id)!)
              .filter((a) => a && !a.hidden),
          },
        ]),
    ...groupAccounts(shown),
  ].filter((g) => g.accounts.length);

  const row = (a: ManagedAccount, group: string) => {
    const key = `${group}:${a.id}`;
    return (
      <li key={key}>
        <button
          type="button"
          onClick={() => setOpen(open === key ? null : key)}
          aria-expanded={open === key}
          className="group-row disclosure-trigger w-full text-left hover:bg-card-hover"
        >
          <span className="min-w-0 flex-1">
            <span className={`block truncate ${a.hidden ? "italic text-muted" : ""}`}>
              {a.name}
            </span>
            <span className="text-xs capitalize text-muted">
              {a.kind}
              {a.last4 ? ` ·· ${a.last4}` : ""}
              {a.simplefin_id ? " · bank sync" : ""}
            </span>
          </span>
          <span className={`tabular-nums text-sm ${a.balance_cents < 0 ? "text-rose-400" : ""}`}>
            {a.balance_source === "activity"
              ? `Activity ${fmt(a.balance_cents)}`
              : a.balance_source === "unknown"
                ? "Unknown"
                : a.balance_estimated
                  ? `Estimated ${fmt(a.balance_cents)}`
                  : fmt(a.balance_cents)}
          </span>
        </button>
        {open === key && (
          <AutoForm
            action={saveAccount}
            className="grid grid-cols-2 gap-3 border-t border-line/60 p-4"
          >
            <input type="hidden" name="id" value={a.id} />
            <input type="hidden" name="simplefin_id" value={a.simplefin_id ?? ""} />
            <label className="label col-span-2">
              Name
              <input name="name" required defaultValue={a.name} className="input" />
            </label>
            <label className="label">
              Type
              <select name="kind" defaultValue={a.kind} className="input">
                {KINDS.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            <label className="label">
              Last 4
              <input
                name="last4"
                defaultValue={a.last4 ?? ""}
                inputMode="numeric"
                maxLength={4}
                className="input"
              />
            </label>
            <details className="col-span-2">
              <summary className="ui-disclosure-summary list-none min-h-11 cursor-pointer text-sm text-accent">
                Sync settings
              </summary>
              <div className="flex flex-col gap-2">
                <label className="label">
                  Only import bank transactions since
                  <input
                    name="sync_start"
                    type="date"
                    defaultValue={a.sync_start ?? ""}
                    className="input"
                  />
                </label>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="include_pending"
                    defaultChecked={a.include_pending}
                  />{" "}
                  Include pending transactions
                </label>
              </div>
            </details>
            <label className="col-span-2 flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" name="externally_paid" defaultChecked={a.externally_paid} />{" "}
              Purchases paid by others (track shares and IOUs)
            </label>
            <label className="col-span-2 flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" name="hidden" defaultChecked={a.hidden} /> Hide (closed or
              unused)
            </label>
            <Link href={`/?account=${a.id}`} className="btn col-span-2">
              See transactions
            </Link>
          </AutoForm>
        )}
        {open === key && (
          <Form action={removeAccount} className="border-t border-line/60 px-4 py-2">
            <input type="hidden" name="name" value={a.name} />
            <button className="btn-danger">Delete account (only if it has no transactions)</button>
          </Form>
        )}
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={`Search ${accounts.length} accounts`}
          aria-label="Search accounts"
          className="input"
        />
        <AddPanel label="+ Add account">
          <Form closeOnSuccess action={saveAccount} className="ui-form">
            <label className="label">
              Name
              <input name="name" required className="input" />
            </label>
            <label className="label">
              Type
              <select name="kind" defaultValue="checking" className="input">
                {KINDS.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            <label className="label">
              Last 4<input name="last4" inputMode="numeric" maxLength={4} className="input" />
            </label>
            <button className="btn btn-primary">Add account</button>
          </Form>
        </AddPanel>
      </div>
      {!groups.length && (
        <p className="text-muted">{q ? `No account matches “${q}”.` : "No accounts yet."}</p>
      )}
      {groups.map((g) => (
        <details
          key={g.label}
          open={!!q || !("hidden" in g && g.hidden)}
          className="card overflow-hidden p-0"
        >
          <summary className="flex min-h-12 cursor-pointer items-center gap-3 px-4 text-sm font-medium">
            <span className="min-w-0 flex-1">
              {g.label} <span className="text-sm text-muted">{g.accounts.length}</span>
            </span>
            {g.label !== "Frequently used" && !("hidden" in g && g.hidden) && (
              <span
                className="text-sm tabular-nums text-muted"
                title={balanceTotal(g.accounts) === null ? NO_TOTAL_TITLE : undefined}
              >
                {balanceTotal(g.accounts) === null ? "—" : fmt(balanceTotal(g.accounts)!)}
              </span>
            )}
          </summary>
          <ul className="divide-y divide-line/60 border-t border-line/60">
            {g.accounts.map((a) => row(a, g.label))}
          </ul>
        </details>
      ))}
    </div>
  );
}
