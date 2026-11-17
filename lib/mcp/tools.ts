import type { Db } from "../supabase";
import { accountTools } from "./accounts";
import { archiveTools } from "./archive";
import { cardTools } from "./cards";
import { ledgerTools } from "./ledger";
import { peopleTools } from "./people";
import { queryTools } from "./query";
import { spendingTools } from "./spending";
import { toText, type Tool } from "./tool";
import { tripTools } from "./trips";
import { walletTools } from "./wallet";

export const tools = {
  ...ledgerTools,
  ...spendingTools,
  ...cardTools,
  ...walletTools,
  ...tripTools,
  ...peopleTools,
  ...accountTools,
  ...archiveTools,
  ...queryTools,
};
export type ToolName = keyof typeof tools;

// Runs one tool as the MCP server would, for app actions that save the same way.
export async function runTrackerTool(db: Db, tool: ToolName, raw: unknown) {
  const { input, run }: Tool = tools[tool];
  return toText(await run(db, input.parse(raw)));
}
