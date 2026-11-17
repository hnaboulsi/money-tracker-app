// The tools as separate maps, for tests that check schemas, descriptions or handlers on their own.
import type { z } from "zod";
import type { Db } from "../supabase";
import { plainRow } from "./archive";
import { pointsBalances } from "./cards";
import { newExpected } from "./spending";
import type { Tool } from "./tool";
import { tools, type ToolName } from "./tools";

type Tools = typeof tools;
const entries = Object.entries(tools) as [ToolName, Tool][];
const pick = <T>(value: (tool: Tool) => T) =>
  Object.fromEntries(entries.map(([name, tool]) => [name, value(tool)]));

export const schemas = pick((t) => t.input) as { [K in ToolName]: Tools[K]["input"] };
// With the ones checked inside save_expected, save_points and delete_rows.
export const allSchemas = {
  ...schemas,
  track_expected: newExpected,
  update_points_balances: pointsBalances,
  delete_row: plainRow,
};
export const descriptions = pick((t) => t.description);
export const handlers = pick((t) => t.run) as { [K in ToolName]: Tools[K]["run"] };
export const writes = entries.filter(([, t]) => !t.annotations.readOnlyHint).map(([name]) => name);

// A read tool's result before it is turned into text.
export async function readSummary<K extends ToolName>(
  db: Db,
  tool: K,
  raw: z.input<Tools[K]["input"]>,
) {
  const { input, run }: Tool = tools[tool];
  return run(db, input.parse(raw));
}
