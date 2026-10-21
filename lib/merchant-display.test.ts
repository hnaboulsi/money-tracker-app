import { expect, test } from "vitest";
import { merchantDisplay } from "./merchant-display";

test("display-only merchant cleanup preserves custom names and raw descriptors", () => {
  expect(merchantDisplay("Spotify P12AB34CD5")).toBe("Spotify");
  expect(merchantDisplay("eBay O*10-20000-30000")).toBe("eBay");
  expect(merchantDisplay("Amazon.com Amzn.com/Bill WA")).toBe("Amazon");
  expect(merchantDisplay("Spotify annual plan")).toBe("Spotify annual plan");
});
