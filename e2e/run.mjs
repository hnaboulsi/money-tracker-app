import { spawn } from "node:child_process";

const args = [
  "playwright",
  "test",
  "-c",
  "e2e/playwright.config.mjs",
  ...(process.env.E2E_ARGS?.split(" ").filter(Boolean) ?? []),
];
const child = spawn("npx", args, { stdio: "inherit", env: process.env });
child.on("exit", (code) => process.exit(code ?? 1));
