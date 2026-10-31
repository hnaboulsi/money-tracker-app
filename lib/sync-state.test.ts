import { expect, test } from "vitest";
import { syncedAgo, syncMessage } from "./sync-state";

test("sync results name every failed account and relative timestamps use successful reads", () => {
  expect(
    syncMessage({
      accounts: [
        { account_id: "a", name: "Bank A", ok: false, error: "Offline", inserted: 0, merged: 0 },
        { account_id: "b", name: "Bank B", ok: false, error: "Timeout", inserted: 0, merged: 0 },
      ],
    }),
  ).toBe("Bank A: Offline; Bank B: Timeout");
  expect(syncedAgo("2026-08-14T12:00:00Z", Date.parse("2026-08-14T14:00:00Z"))).toBe(
    "Synced 2h ago",
  );
});
