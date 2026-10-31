// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
const state = vi.hoisted(() => ({ sync: vi.fn(), status: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => {
  const router = { refresh: state.refresh };
  return { useRouter: () => router };
});
import { SyncButton, SyncProvider } from "./sync-button";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const idle = (at = "t0", lastError: string | null = null) => ({
  active: null,
  latest: null,
  lastFinishedAt: at,
  lastError,
});
const busy = () => ({
  active: { id: "run" },
  latest: { id: "run" },
  lastFinishedAt: "t0",
  lastError: null,
});
let root: Root, host: HTMLDivElement;
const show = async (ui = <SyncButton />) =>
  act(async () => root.render(<SyncProvider>{ui}</SyncProvider>));
const press = async () => act(async () => host.querySelector("button")!.click());
const tick = async (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const label = () => host.querySelector("button")!.textContent;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-14T14:00:00Z"));
  state.sync.mockReset();
  state.status.mockReset().mockImplementation(async () => Response.json(idle()));
  vi.stubGlobal("fetch", (url: string, init: unknown) =>
    url === "/api/sync/status" ? state.status() : state.sync(url, init),
  );
  state.refresh.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
test("sync is scoped, disabled while pending, refreshes after success and dismisses the toast after three seconds", async () => {
  let finish!: (r: unknown) => void;
  state.sync.mockImplementation(
    () =>
      new Promise((r) => {
        finish = r;
      }),
  );
  act(() =>
    root.render(
      <SyncProvider>
        <SyncButton
          accountId="account-a"
          accountName="Bank A"
          lastSyncedAt="2026-11-14T12:00:00Z"
        />
      </SyncProvider>,
    ),
  );
  expect(host.textContent).toContain("Synced 2h ago");
  act(() => host.querySelector("button")!.click());
  expect(host.querySelector("button")!.disabled).toBe(true);
  expect(host.textContent).toContain("Syncing");
  expect(host.querySelector(".ui-spinner")).not.toBeNull();
  await act(async () =>
    finish(
      Response.json({ inserted: 3, syncedAt: "2026-11-14T14:00:00Z", accounts: [{ ok: true }] }),
    ),
  );
  expect(state.sync).toHaveBeenCalledWith(
    "/api/sync",
    expect.objectContaining({ method: "POST", body: JSON.stringify({ accountId: "account-a" }) }),
  );
  expect(state.refresh).toHaveBeenCalledOnce();
  expect(host.querySelector('[role="status"]')?.textContent).toBe("3 new transactions");
  act(() => vi.advanceTimersByTime(3000));
  expect(host.querySelector(".ui-toast")).toBeNull();
});
test("partial failures name failed accounts and refresh successful imports without claiming complete success", async () => {
  state.sync.mockResolvedValue(
    Response.json({
      error: "Partial failure",
      accounts: [
        { account_id: "a", name: "Bank A", ok: false, error: "Offline", inserted: 0, merged: 0 },
        { account_id: "b", name: "Bank B", ok: false, error: "Timeout", inserted: 0, merged: 0 },
        { account_id: "c", name: "Bank C", ok: true, error: null, inserted: 1, merged: 0 },
      ],
    }),
  );
  act(() =>
    root.render(
      <SyncProvider>
        <SyncButton />
      </SyncProvider>,
    ),
  );
  await act(async () => host.querySelector("button")!.click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    "Bank A: Offline; Bank B: Timeout",
  );
  expect(state.refresh).toHaveBeenCalledOnce();
  expect(host.querySelector('[role="status"]')).toBeNull();
});

test("a tab opened or reloaded during a sync follows it, refreshes once when it ends, then stops asking", async () => {
  state.status.mockImplementation(async () => Response.json(busy()));
  await show();
  expect(label()).toBe("Syncing");
  expect(host.querySelector("button")!.disabled).toBe(true);
  await tick(6000);
  expect(state.status).toHaveBeenCalledTimes(3);
  expect(state.refresh).not.toHaveBeenCalled();
  state.status.mockImplementation(async () => Response.json(idle("t1")));
  await tick(3000);
  expect(label()).toBe("Sync now");
  expect(state.refresh).toHaveBeenCalledOnce();
  await tick(60000);
  expect(state.status).toHaveBeenCalledTimes(4);
  expect(state.refresh).toHaveBeenCalledOnce();
  expect(host.querySelector(".ui-toast")).toBeNull();
});
test("an idle tab asks again only when it regains focus", async () => {
  await show();
  await tick(60000);
  expect(state.status).toHaveBeenCalledOnce();
  state.status.mockImplementation(async () => Response.json(busy()));
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(label()).toBe("Syncing");
});
test("a followed sync that fails says so in red until dismissed", async () => {
  state.status.mockImplementation(async () => Response.json(busy()));
  await show();
  state.status.mockImplementation(async () => Response.json(idle("t1", "Bank B: Timeout")));
  await tick(3000);
  await tick(10000);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    "Last sync failed: Bank B: Timeout",
  );
});
test("pressing while another sync runs follows it without an error", async () => {
  await show();
  state.sync.mockResolvedValue(
    Response.json({ error: "A sync is already running." }, { status: 409 }),
  );
  state.status.mockImplementation(async () => Response.json(busy()));
  await press();
  expect(label()).toBe("Syncing");
  expect(host.querySelector(".ui-toast")).toBeNull();
  state.status.mockImplementation(async () => Response.json(idle("t1")));
  await tick(3000);
  expect(label()).toBe("Sync now");
  expect(state.refresh).toHaveBeenCalledOnce();
});
test("pressing again within a minute says it is up to date and fades, unless the last sync failed", async () => {
  await show();
  state.sync.mockResolvedValue(
    Response.json(
      { error: "Please wait a minute between syncs.", lastError: null },
      { status: 429 },
    ),
  );
  await press();
  expect(host.querySelector('[role="status"]')?.textContent).toBe("Already up to date");
  expect(host.querySelector(".ui-negative")).toBeNull();
  expect(state.refresh).toHaveBeenCalledOnce();
  await tick(3000);
  expect(host.querySelector(".ui-toast")).toBeNull();
  state.sync.mockResolvedValue(
    Response.json(
      { error: "Please wait a minute between syncs.", lastError: "Bank B: Timeout" },
      { status: 429 },
    ),
  );
  await press();
  await tick(10000);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    "Last sync failed: Bank B: Timeout",
  );
});
test("a full sync updates each account that succeeded and leaves the one that failed", async () => {
  const old = "2026-11-14T12:00:00Z";
  await show(
    <>
      <SyncButton />
      <SyncButton accountId="a" lastSyncedAt={old} />
      <SyncButton accountId="b" lastSyncedAt={old} />
    </>,
  );
  state.sync.mockResolvedValue(
    Response.json({
      error: "Bank B: Timeout",
      accounts: [
        { account_id: "a", name: "Bank A", ok: true, recent_ok: true },
        { account_id: "b", name: "Bank B", ok: false, recent_ok: false, error: "Timeout" },
      ],
    }),
  );
  await press();
  expect([...host.querySelectorAll(".ui-caption")].map((e) => e.textContent)).toEqual([
    "Not synced yet",
    "Synced just now",
    "Synced 2h ago",
  ]);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Bank B: Timeout");
});
test("a dropped connection follows the sync if it is still running", async () => {
  await show();
  state.sync.mockRejectedValue(new Error("offline"));
  state.status.mockImplementation(async () => Response.json(busy()));
  await press();
  expect(label()).toBe("Syncing");
  expect(host.querySelector(".ui-toast")).toBeNull();
});
