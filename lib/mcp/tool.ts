import type { McpServer } from "@modelcontextprotocol/server";
import type { z } from "zod";
import type { Db } from "../supabase";
import { dbFor, type ToolContext } from "./request";

// What a client may assume before calling a tool. Every tool stays inside the owner's account, bank sync included.
export const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
export const ADD = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
export const WRITE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
// Calling one of these twice can save two records.
export const ADD_NOT_IDEMPOTENT = { ...ADD, idempotentHint: false };
export const WRITE_NOT_IDEMPOTENT = { ...WRITE, idempotentHint: false };

export type Tool<Input extends z.ZodType = z.ZodType> = {
  title?: string;
  description: string;
  annotations: typeof READ & { idempotentHint?: boolean };
  input: Input;
  // Keeps working after the client disconnects or the request times out.
  outlivesRequest?: boolean;
  // Text is sent as is; anything else is sent as JSON.
  run(db: Db, args: z.output<Input>): Promise<string | object>;
};

// Types `run` from `input`.
export const defineTool = <Input extends z.ZodType>(tool: Tool<Input>) => tool;

// The call did part of its work: the message is a result to report, marked as an error.
export class PartialFailure extends Error {}

export const toText = (result: string | object) =>
  typeof result === "string" ? result : JSON.stringify(result);
const content = (text: string) => ({ content: [{ type: "text" as const, text }] });

export function registerTools(server: McpServer, tools: Record<string, Tool>) {
  for (const [
    name,
    { title, description, annotations, input, outlivesRequest, run },
  ] of Object.entries(tools))
    server.registerTool(
      name,
      { title, description, annotations, inputSchema: input },
      async (args: unknown, ctx: ToolContext) => {
        try {
          return content(toText(await run(dbFor(ctx, { outlivesRequest }), args)));
        } catch (e) {
          const { message } = e as Error;
          return {
            ...content(e instanceof PartialFailure ? message : `Error: ${message}`),
            isError: true,
          };
        }
      },
    );
}
