# Deploying

## The demo on Vercel

1. Import the repository. The build command is the default `npm run build`.
2. Set one environment variable: `DEMO=1`. The app refuses to start if a service role key, a bank URL, a reader database URL or a hosted Supabase URL is set beside it.
3. Deploy. The build downloads PostgREST and checks its checksum, writes the database snapshot, and runs `next build`.

The data ends on the day of the build and continues for 45 days after it. To rebuild every week:

1. Create a deploy hook for the production branch (Project settings, Git) and save its URL as `DEPLOY_HOOK_URL`.
2. Set `CRON_SECRET` to a long random string. Vercel sends it with each scheduled request.

`vercel.json` calls `/api/rebuild` on Mondays, which checks the secret and calls the hook. Without these two variables the demo still works, but its data stops moving 45 days after the build.

The build unpacks a `.tar.xz` file, so the build image needs `tar` with `xz`.

## The full app

1. Create a Supabase project and apply `supabase/migrations` in order (`npx supabase db push`).
2. Create your user, turn off new sign-ups, and make that user the owner:

   ```sql
   insert into app_owner values ('<your user id>');
   ```

3. Set the variables from `.env.example` in Vercel. `APP_URL` is the public address, used by Google sign-in.
4. For bank sync, set `SIMPLEFIN_ACCESS_URL` and add a job to `vercel.json`. It uses the same `CRON_SECRET`:

   ```json
   { "path": "/api/sync", "schedule": "43 12 * * *" }
   ```

5. For the MCP query tool, give the read-only role a password and put its connection string in `MCP_READER_DATABASE_URL`:

   ```sql
   alter role mcp_reader password '<long random>';
   ```

For local work, `npx supabase start` runs the whole stack. Copy `.env.example` to `.env.local`, fill in the keys it prints, and run `npm run dev`.
