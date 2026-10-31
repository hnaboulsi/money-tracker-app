import { expect, test } from "vitest";
import { airlineDisplay, routeDisplay } from "./flight-display";

test("airline cleanup keeps the cabin separate; routes retain unknown airports", () => {
  expect(airlineDisplay("United (Economy)")).toBe("United");
  expect(airlineDisplay("Delta Air Lines / SkyWest DBA Delta Connection")).toBe("Delta");
  expect(routeDisplay("DEN-BOS-DEN")).toEqual({ title: "Denver → Boston", roundTrip: true });
  expect(routeDisplay("ZZZ-DEN").title).toBe("ZZZ → Denver");
});
