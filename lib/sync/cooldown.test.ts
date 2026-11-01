import { expect, it } from "vitest";
import { runSync } from "./run";
import type { Db } from "../supabase";

it("a manual sync bypasses the hour cooldown but still enforces one minute", async () => {
  const { SIMPLEFIN_ACCESS_URL: original } = process.env;
  delete process.env.SIMPLEFIN_ACCESS_URL;
  let secondsAgo = 120;
  const chain = {
    select: () => chain,
    order: () => chain,
    limit: () => chain,
    maybeSingle: async () => ({
      data: { created_at: new Date(Date.now() - secondsAgo * 1000).toISOString() },
      error: null,
    }),
  };
  const db = {
    from: () => chain,
    rpc: (name: string) => {
      const result = {
        data:
          name === "begin_sync_attempt"
            ? [{ outcome: secondsAgo < 60 ? "cooldown" : "running" }]
            : null,
        error: null,
      };
      return {
        abortSignal: () => Promise.resolve(result),
        then: (resolve: (r: unknown) => unknown) => Promise.resolve(resolve(result)),
      };
    },
  } as unknown as Db;
  try {
    await expect(runSync(db, { trigger: "manual" })).rejects.toThrow(
      "SIMPLEFIN_ACCESS_URL is not set",
    );
    secondsAgo = 30;
    await expect(runSync(db, { trigger: "manual" })).rejects.toThrow("wait a minute");
  } finally {
    if (original === undefined) delete process.env.SIMPLEFIN_ACCESS_URL;
    else process.env.SIMPLEFIN_ACCESS_URL = original;
  }
});
