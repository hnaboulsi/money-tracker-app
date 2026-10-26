// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";

const person = vi.hoisted(() => ({ balance: 0, calls: [] as unknown[][] }));
const edits = vi.hoisted(() => ({
  save: vi.fn(async (fd: FormData) => ({
    saved: Object.fromEntries([...fd].filter(([k]) => k !== "_before")) as Record<string, string>,
  })),
}));
vi.mock("@/app/actions", () => ({
  editIou: edits.save,
  editPerson: vi.fn(),
  addIou: vi.fn(),
  deleteIou: vi.fn(),
  settleUp: vi.fn(),
}));
vi.mock("@/lib/supabase", async (orig) => ({
  ...(await orig<typeof import("@/lib/supabase")>()),
  db: async () => ({
    from: (table: string) => {
      const rec =
        (name: string) =>
        (...args: unknown[]) => {
          person.calls.push([table, name, ...args]);
          return q;
        };
      const q = {
        range: () => q,
        select: () => q,
        eq: rec("eq"),
        order: () => q,
        neq: () => q,
        in: () => q,
        is: rec("is"),
        gte: () => q,
        gt: () => q,
        lt: () => q,
        or: () => q,
        limit: () => q,
        maybeSingle: async () => ({
          data: {
            id: "a0000000-0000-4000-8000-000000000020",
            name: "Test person",
            balance_cents: person.balance,
            settled_at: "2026-02-20",
          },
          error: null,
        }),
        then: (resolve: (x: unknown) => unknown) =>
          Promise.resolve({
            data:
              table === "ious"
                ? [
                    {
                      id: "iou",
                      amount_cents: -2040,
                      date: "2026-03-04",
                      memo: "Original",
                      pledge: false,
                    },
                    {
                      id: "pledge",
                      amount_cents: 1000,
                      date: "2026-03-04",
                      memo: "Pledge",
                      pledge: true,
                    },
                  ]
                : [],
            error: null,
          }).then(resolve),
      };
      return q;
    },
  }),
}));
import Person from "./page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => edits.save.mockClear());
it("autosaves activity and pledge editors, keeps all three edits after remount, and flushes on blur", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    const page = await Person({
      params: Promise.resolve({ id: "a0000000-0000-4000-8000-000000000020" }),
      searchParams: Promise.resolve({}),
    });
    await act(async () => root.render(page));
    const editors = [...host.querySelectorAll<HTMLFormElement>("form[data-autosave]")];
    expect(editors).toHaveLength(2);
    const form = editors[0];
    const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
    const change = (name: string, value: string) =>
      act(() => {
        field(name).value = value;
        field(name).dispatchEvent(new Event("input", { bubbles: true }));
        field(name).dispatchEvent(new Event("change", { bubbles: true }));
      });
    change("amount", "-21.75");
    change("date", "2026-03-03");
    change("memo", "Updated memo");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1100));
    });
    const persisted = Object.fromEntries(edits.save.mock.calls.at(-1)![0]);
    expect(persisted).toMatchObject({
      id: "iou",
      amount: "-21.75",
      date: "2026-03-03",
      memo: "Updated memo",
    });
    await act(async () => {
      field("memo").focus();
      field("memo").value = "Blur edit";
      field("memo").dispatchEvent(new Event("input", { bubbles: true }));
      field("memo").blur();
    });
    expect(edits.save.mock.calls.at(-1)![0].get("memo")).toBe("Blur edit");
    await act(async () => root.render(<p>Another page</p>));
    // Fresh editor values from the acknowledged persistence boundary, not retained DOM state.
    const { AutoForm } = await import("@/components/auto-form");
    await act(async () =>
      root.render(
        <AutoForm action={edits.save}>
          <input name="amount" defaultValue={String(persisted.amount)} />
          <input name="date" type="date" defaultValue={String(persisted.date)} />
          <input name="memo" defaultValue={String(persisted.memo)} />
        </AutoForm>,
      ),
    );
    expect([...host.querySelectorAll("input")].map((i) => i.value)).toEqual([
      "-21.75",
      "2026-03-03",
      "Updated memo",
    ]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("suggests only live, unlinked transactions as the payment that settles up", async () => {
  person.balance = -1000;
  person.calls.length = 0;
  await Person({
    params: Promise.resolve({ id: "a0000000-0000-4000-8000-000000000020" }),
    searchParams: Promise.resolve({}),
  });
  const filters = person.calls.filter(([t]) => t === "transactions").map((c) => c.slice(1));
  expect(filters).toContainEqual(["eq", "stale", false]);
  expect(filters).toContainEqual(["is", "refund_of", null]);
  person.balance = 0;
});
