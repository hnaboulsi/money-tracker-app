# Money tracker

A personal finance app for one person that answers what they really spent, after refunds, shared bills and card credits.

Demo: https://money-tracker-demo-five.vercel.app

![A tour of the demo: spending, one shared dinner, cards, a trip and net worth](docs/demo.gif)

## One dinner

Your bank sees a $100 dinner as $100 spent. Suppose a friend owes $40 of it and your card gives $10 back.

| What happens                      | How it is stored                                  | Restaurant spending |
| --------------------------------- | ------------------------------------------------- | ------------------: |
| You pay $100 with a card          | A transaction of -$100                            |                $100 |
| Your friend agrees to pay you $40 | An IOU on that transaction                        |                $100 |
| They send the $40                 | The deposit is linked to the IOU as its repayment |                 $60 |
| The card pays a $10 dining credit | The credit is linked to the dinner as a credit    |                 $50 |

A promise does not lower spending; money that arrives does. The $40 is not income, and it lands in the dinner's category and month even if it arrives weeks later (a setting can use the arrival date instead). The demo contains this dinner: search for "Little Fern". `scripts/demo-seed.test.mjs` checks its numbers against the real view.

## Where to look

- **Pending to posted:** `lib/match.ts` decides whether a bank charge is new, or one already stored that has since posted under a new ID or date. When it is not sure, it asks instead of guessing.
- **Repayment limits:** `check_purchase_debts` and `check_reimbursement_links` in `supabase/migrations/*_people.sql` stop a purchase from being paid back more than it cost, whoever writes.
- **What counts as spending:** the `spending_entries` view in `supabase/migrations/*_spending.sql`. Every page, export and tool reads it.
- **Undo:** `undo_logged_change` in `supabase/migrations/*_mcp.sql` reverses a logged edit, and refuses if a later edit touched the same field.
- **Concurrency:** `race` in `scripts/test-db.sh` runs the same write in two sessions at once, such as two $75 repayments from one $100 deposit.

The app also has an MCP server, so an AI assistant can read and edit the ledger through the same rules (`app/api/mcp`, `lib/mcp`). The demo does not expose it.

## Tests

- `npm test`: unit and component tests, and the demo data checked in a real schema.
- `npm run test:db`: the SQL rules and concurrency tests on a throwaway Postgres 17.
- `npm run test:ui` and the other `test:` scripts: a real browser against the app, Postgres and PostgREST. Sign-in and the bank are simulated.
- `npm run test:demo`: builds the demo, opens every page at phone and desktop width, and checks that four kinds of save are refused.

The database and browser tests need Postgres 17 (`PG_BIN` is its `bin` folder), and the browser tests also need `postgrest` on the `PATH`. `.github/workflows/ci.yml` shows the full setup.

## The demo has no hosted database

Free hosted databases pause when nobody visits. The demo instead carries its database inside the server function: Postgres compiled to WebAssembly, with the real PostgREST beside it. The pages run the same queries as the full app. It is read-only and needs no secrets. `demo/README.md` explains how it works.

## Run it

The demo, with made-up data (Node 22, on Linux x64 or an Apple silicon Mac):

```sh
npm ci
DEMO=1 npm run build
DEMO=1 npm start
```

Then open http://localhost:3000. To run the full app with your own Supabase project, see [DEPLOY.md](DEPLOY.md).

## Known limits

- One owner per installation, US dollars only.
- The database takes "today" from Los Angeles time, whatever `TZ_NAME` says.
- Bank data comes only from SimpleFIN, which returns about 45 days per request, so older history arrives one range per sync.
- Undo covers transaction edits. Other changes are logged, and deleted rows can be restored from the archive.
- The first visit to an idle demo waits about two seconds while its database starts.

## About this copy

I built and use this app in a private repo, whose history is full of my own finances. This is a cleaned copy: the commits rebuild the finished code one feature at a time. The ones before the demo are dated to when I added or reworked that feature in the private repo. All data in it, in the demo and in the tests, is made up.
