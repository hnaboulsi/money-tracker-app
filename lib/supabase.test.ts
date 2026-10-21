import { expect, it, vi } from "vitest";
import { allByIds } from "./supabase";

it("merges overlapping related rows once and bounds requests and concurrency", async () => {
  const ids = Array.from({ length: 201 }, (_, i) => String(i));
  const requested: string[][] = [];
  let active = 0,
    peak = 0;
  const rows = await allByIds([...ids, ids[0]], async (chunk) => {
    requested.push(chunk);
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 0));
    active--;
    return { data: [...chunk.map((id) => ({ id })), { id: "shared-refund" }], error: null };
  });
  expect(requested.flat()).toEqual(ids);
  expect(Math.max(...requested.map((chunk) => chunk.length))).toBeLessThanOrEqual(40);
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(4);
  expect(rows).toHaveLength(202);
  expect(rows.filter((row) => row.id === "shared-refund")).toHaveLength(1);
});

it("paginates every ID batch before merging overlapping results", async () => {
  const evidence = Array.from({ length: 1001 }, (_, i) => ({ id: `refund-${i}` }));
  const pages: number[] = [];
  const rows = await allByIds(
    Array.from({ length: 41 }, (_, i) => String(i)),
    async (_chunk, from, to) => {
      pages.push(from);
      return { data: evidence.slice(from, to + 1), error: null };
    },
  );
  expect(pages.sort((a, b) => a - b)).toEqual([0, 0, 1000, 1000]);
  expect(rows).toEqual(evidence);
});

it("avoids empty filters and surfaces a failed batch instead of returning partial money", async () => {
  const page = vi.fn();
  expect(await allByIds([], page)).toEqual([]);
  expect(page).not.toHaveBeenCalled();
  await expect(
    allByIds(["charge"], async () => ({ data: null, error: { message: "Provider unavailable" } })),
  ).rejects.toThrow("Provider unavailable");
});
