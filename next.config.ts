import type { NextConfig } from "next";
import { DEMO } from "./lib/demo";

// Every page reads the session, so Cache Components' static shell buys nothing here.
const nextConfig: NextConfig = {
  poweredByHeader: false,
  agentRules: false, // otherwise `next dev` writes an AGENTS.md into the repo
  serverExternalPackages: ["@electric-sql/pglite", "@electric-sql/pglite-socket"],
  // The bundler cannot see files the demo database reads at run time.
  outputFileTracingIncludes: DEMO
    ? {
        "/*": [
          "./demo/generated/*",
          "./node_modules/@electric-sql/pglite/dist/{pglite.wasm,pglite.data,initdb.wasm,pg_trgm.tar.gz}",
        ],
      }
    : {},
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
  async redirects() {
    return [
      { source: "/flights", destination: "/points", permanent: false },
      { source: "/income", destination: "/", permanent: false },
      { source: "/monthly", destination: "/spending", permanent: false },
      { source: "/payments", destination: "/cards", permanent: false },
      { source: "/review", destination: "/?view=uncategorized", permanent: false },
      { source: "/sort", destination: "/?view=uncategorized", permanent: false },
      { source: "/more/cards", destination: "/cards", permanent: true },
      { source: "/more/payments", destination: "/cards", permanent: true },
      { source: "/more/card-payments", destination: "/cards", permanent: true },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
