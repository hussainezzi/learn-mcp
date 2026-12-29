Live MCP URL: https://learn-mcp-step-06.hussainezzi03-5ba.workers.dev/mcp

# Step 06 notes: production data access on Neon

The step 5 sales server, made ready for paying customers:
- it reaches Neon through Hyperdrive, as a least-privilege role;
- it has tools that page and summarize, and one tool that writes orders;
- Postgres itself keeps every company's rows apart with row-level security.

## Branches and roles

| Neon branch | Used for |
|---|---|
| `step-06` | production: the deployed Worker, through Hyperdrive |
| `step-06-dev` | local `npm run dev` and experiments |

| Role | What it may do | Who uses it |
|---|---|---|
| `neondb_owner` | owns the tables; runs migrations and the seed | the `db:*` scripts only |
| `stockroom_app` | read and write rows in `sales`, read the demo spreadsheet; no `CREATE`, `TRUNCATE` or `BYPASSRLS` | the Worker |

`stockroom_app` is created in a migration (`0005`), not in the Neon console: a role made in the console joins `neon_superuser` and gets `BYPASSRLS`, which skips every policy. Its password is set by `npm run db:connector-password` from the git-ignored `.dev.vars`.

## Hyperdrive

- **Pooling.** A Worker can't keep connections open between requests. Before, every tool call opened a fresh TLS connection to Neon and logged in. Now the Worker connects to Hyperdrive, near it on Cloudflare's network, which keeps up to 20 connections to Neon already open and lends them out. Calls skip the slow handshake, and a burst of requests can't use up Neon's connection limit.
- **Query caching is off.** The cache keys on the query text. Two companies send identical SQL, and the company lives in a transaction setting the cache can't see, so a cache could hand one company another company's answer.

## Tools

| Tool | What it does |
|---|---|
| `list_orders` | one page of orders, newest first (20 by default, at most 50), filtered by date, customer or product; a `nextCursor` fetches the next page (keyset pagination, so no order is skipped or repeated) |
| `get_sales_summary` | totals by month, product or customer for a period, plus the period's totals |
| `create_order` | a validated order and its lines in one transaction, each line charged today's list price (the copy on purpose from step 5) |
| `describe_schema`, `answer_business_question`, `compare_designs` | from step 5 |

## Row-level security

- **On every table.** Every `sales` table has row-level security enabled **and forced**, so it applies to the owner too.
- **One policy, for all roles.** It checks `USING` (which rows may be read) and `WITH CHECK` (which rows may be written) against `org_id = current_setting('app.tenant_id', true)`.
- **Fails closed.** With no company set, `current_setting(..., true)` is NULL, so nothing matches: no rows, and no writes.
- **`forTenant`.** Every tool runs inside `forTenant` (`src/db.ts`), which:
  1. opens a transaction;
  2. sets the company from the verified token with `set_config('app.tenant_id', $1, true)`;
  3. runs the tool's queries;
  4. commits.

  The setting ends with the transaction, so a pooled connection never carries a company into the next request.
- **The seed script** reads the demo company's rows as `demo`, then switches the setting and writes as the target company.

### The gaps row-level security doesn't cover, and how each is closed

| Gap | How it's closed | Checked by |
|---|---|---|
| "Not found" vs "not yours" reveals other companies' rows | the same message for both | `create-order.test.ts`, `data-matrix.test.ts` |
| `SECURITY DEFINER` functions run with their owner's rights | the connector can run none | `leak-gaps.test.ts` |
| Views run with their owner's rights; materialized views are copies | the connector can read none that isn't `security_invoker` | `leak-gaps.test.ts` |
| `TRUNCATE` ignores row-level security | neither role may truncate | `roles.test.ts`, `leak-gaps.test.ts` |
| Caches that don't see the company | Hyperdrive query caching off | the Hyperdrive config |
| Rows in logs and errors | errors log only the Postgres error code; the model gets a generic message | `dbFailure` in `src/sales-tools.ts` |
| A role that skips the policies | the connector has no `BYPASSRLS`; the policies are forced on the owner | `roles.test.ts` |

## Which check catches which bug

The tests plant three bugs on purpose. Each test asserts that the right check *reports* the bug, so it can't be forgotten in the code.

| Planted bug | Data matrix (act as A, look for B's rows) | Query check (read the SQL, and run it bypassing RLS) |
|---|---|---|
| 1. A policy with `WITH CHECK (true)` | **Catches it**: A can write a row for B | not its job |
| 2. A query run outside `forTenant` (no company set) | **Catches it**: A can't see even its own rows | not its job |
| 3. A tool query with no `org_id` in its `WHERE` | **Misses it**: row-level security still hides B's rows, so nothing leaks to find | **Catches it**: the SQL reads `sales.customers` with no `org_id` filter, and run as the superuser it returns B's rows |

So the matrix proves the *database* guard works, and the query check proves the *code* guard is still there. Bug 3 is invisible today, but it would leak the day a policy is dropped or a role gets `BYPASSRLS`. Both guards are needed.

## Tests

`npm test` runs against a real, throwaway Postgres 17 in Docker, never a mock. The setup mirrors Neon: an ordinary owner role runs the migrations, and the tools run as `stockroom_app`. 74 tests cover:
- the roles' rights;
- paging and summaries;
- `create_order`, including the rollback;
- the data matrix and the planted bugs;
- the query check;
- the gaps;
- the step 5 tests.

## Results (deployed 29 December 2026)

- Migrations `0005` and `0006` applied to the `step-06` production branch; the Worker deployed with `BETTER_AUTH_SECRET` as a Cloudflare secret.
- `POST /mcp` without a token returns 401; `/.well-known/oauth-protected-resource` points to the server's own sign-in.
- A fresh company ("Hussain's company") signed up and was seeded with 166 orders.
- **Claude** (`claude-sign-in.png`, `claude.png`): signed in, then `create_order` found Ali Traders and both products, priced the lines at today's list prices (total Rs 5,850) and asked before saving.
- **ChatGPT** (`chatgpt.png`): signed in with the same account; the sales summary shows the company's own 166 orders, Rs 65.15 lakh revenue, and a monthly breakdown.
- **Hyperdrive in use:** `pg_stat_activity` on the production branch showed 4 open connections as `stockroom_app`: Hyperdrive's pool, held open for the Worker.

## Practice answers


## Reflection

The biggest lesson for me was Hyperdrive. Before, every tool call opened its own new connection to Neon. With many customers at once, that would pile up until the database hit its connection limit and started refusing people. Hyperdrive sits in between: it keeps up to 20 connections to the database already open and lends them out. When more requests arrive than there are free connections, Hyperdrive makes them wait in a queue for a free connection, so the database is never overloaded and keeps serving everyone. Each call is also faster, because it skips the slow login handshake.

I also learned that one lock isn't enough. The code filters every query by company, and now the database itself (row-level security) hides other companies' rows too. The planted bugs showed why both are needed: a missing filter in the code was invisible while the database lock held, and only a check that reads the queries themselves caught it.

