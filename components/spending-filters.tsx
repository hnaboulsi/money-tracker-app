"use client";
import { useRouter } from "next/navigation";

// The account filter as a pop-up button: it always shows the current choice and switches as soon as you pick another.
// Changing the account clears an open category, which may not exist in the other account.
export function AccountPicker({
  month,
  account,
  gross,
  accounts,
}: {
  month: string;
  account: string;
  gross: boolean;
  accounts: { id: string; name: string }[];
}) {
  const router = useRouter();
  return (
    <select
      aria-label="Account"
      data-navigates=""
      value={account}
      className="sp-control sp-account-picker"
      onChange={(e) => {
        const next = new URLSearchParams({ month });
        if (gross) next.set("basis", "gross");
        if (e.target.value) next.set("account", e.target.value);
        router.push(`/spending?${next}`);
      }}
    >
      <option value="">All accounts</option>
      {accounts.map((a) => (
        <option key={a.id} value={a.id}>
          {a.name}
        </option>
      ))}
    </select>
  );
}
