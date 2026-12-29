# The demo's database

The app talks to Supabase through supabase-js, which speaks to PostgREST, which speaks to Postgres.
The demo has to stay up for months at no cost, and free hosted databases pause when nobody visits.
So in demo mode the server function carries its own database:

1. `build.mjs` runs before `next build`. It loads the schema and the made-up data into
   [PGlite](https://pglite.dev) (Postgres compiled to WebAssembly) and saves the data directory as a
   snapshot. It also downloads the PostgREST binary and checks its checksum. Both land in
   `demo/generated`, which is not committed.
2. `server.ts` runs once per server instance. It loads the snapshot into memory, opens it on a
   loopback port, and starts PostgREST beside it.
3. `demoFetch` replaces the network call in supabase-js. It signs the request as the demo owner,
   passes it to that PostgREST, and refuses everything that is not a read.

The pages run the same queries, views and row level security as the real app. Nothing in this
folder parses or rewrites a query.

`access.sql` also removes the write privileges from the demo's database role, so a write would fail
there even if `demoFetch` let it through.
