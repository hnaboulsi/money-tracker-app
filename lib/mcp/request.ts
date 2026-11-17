import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { tokenDb } from "../supabase";

// The request being served, so tools stop their database calls when it ends and logs can name it.
export const requestContext = new AsyncLocalStorage<{
  id: string;
  signal: AbortSignal;
  authTimedOut?: boolean;
}>();

export type ToolContext = { http?: { authInfo?: { token: string } } };
export const dbFor = (ctx: ToolContext, { outlivesRequest = false } = {}) =>
  tokenDb(
    ctx.http!.authInfo!.token,
    outlivesRequest ? undefined : requestContext.getStore()?.signal,
  );

// Answers before the host's function limit even if the handler or its stream stalls.
export function withDeadline(handler: (req: Request) => Promise<Response>) {
  return async function handle(req: Request) {
    if (req.signal.aborted) return new Response(null, { status: 499 });
    const deadline = AbortSignal.timeout(265_000);
    const signal = AbortSignal.any([req.signal, deadline]);
    const id = randomUUID(),
      started = Date.now();
    const context: NonNullable<ReturnType<typeof requestContext.getStore>> = { id, signal };
    let abort: () => void = () => {};
    const stopped = new Promise<Response>((resolve) => {
      abort = () => {
        if (deadline.aborted) console.warn("MCP deadline", { id, method: req.method });
        resolve(
          deadline.aborted
            ? Response.json(
                {
                  error:
                    "MCP request timed out. Check whether any write was saved before retrying.",
                  request_id: id,
                },
                { status: 504 },
              )
            : new Response(null, { status: 499 }),
        );
      };
      signal.addEventListener("abort", abort, { once: true });
    });
    try {
      // Next can supply a Request from a different JS realm.
      const init: RequestInit & { duplex: "half" } = {
        method: req.method,
        headers: req.headers,
        body: req.body,
        signal,
        duplex: "half",
      };
      const request = new Request(req.url, init);
      const response = await Promise.race([
        requestContext.run(context, () => handler(request)),
        stopped,
      ]);
      if (context.authTimedOut)
        return Response.json(
          { error: "Authentication is temporarily unavailable", request_id: id },
          { status: 503 },
        );
      if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream"))
        return response;
      // A stalled transport can outlive its handler's returned Response.
      const stream = new TransformStream<Uint8Array, Uint8Array>();
      void response.body.pipeTo(stream.writable, { signal }).then(
        () => {
          const durationMs = Date.now() - started;
          if (durationMs >= 2000) console.info("MCP stream complete", { id, durationMs });
        },
        () => {
          if (deadline.aborted) console.warn("MCP stream deadline", { id, method: req.method });
        },
      );
      return new Response(stream.readable, { status: response.status, headers: response.headers });
    } finally {
      signal.removeEventListener("abort", abort);
    }
  };
}
