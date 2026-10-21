import { expect, test } from "vitest";
import { oauthRedirectHost, safeNext } from "./auth";

test("only approved MCP redirects may receive an authorization code", () => {
  expect(oauthRedirectHost("https://claude.ai/api/mcp/auth_callback")).toBe("claude.ai");
  expect(oauthRedirectHost("https://chatgpt.com/connector_platform_oauth_redirect")).toBe(
    "chatgpt.com",
  );
  expect(oauthRedirectHost("http://localhost:41000/callback")).toBe("localhost");
  const meta = "https://agent.meta.ai/api/hatch/oauth/callback";
  expect(oauthRedirectHost(meta)).toBe("agent.meta.ai");
  for (const bad of [
    meta + "x",
    meta + "?other=1",
    meta + "#f",
    meta.replace("https:", "http:"),
    "https://agent.meta.ai/other",
    "https://evil.meta.ai/api/hatch/oauth/callback",
  ])
    expect(oauthRedirectHost(bad)).toBeNull();
  for (const bad of [
    "https://evil.example/cb",
    "https://claude.ai.evil.example/cb",
    "https://evil.example/claude.ai",
    "http://claude.ai/cb",
    "https://claude.ai@evil.example/cb",
    "https://localhost/cb",
    "javascript:alert(1)",
    "",
    null,
    undefined,
  ])
    expect(oauthRedirectHost(bad)).toBeNull();
});

test("sign-in only returns to a path on this site", () => {
  expect(safeNext("/spending?month=2026-10")).toBe("/spending?month=2026-10");
  for (const bad of ["//evil.example", "/\\evil.example", "https://evil.example", "/\tx", "", null])
    expect(safeNext(bad)).toBe("/");
});
