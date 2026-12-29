# Tenancy decision record

**Status:** accepted, 29 December 2026
**Context:** Stockroom is signing many small distributors on a shared plan, and one large retailer that insists on its own database and its own sign-in. One deployment must serve them all, and a single leak between companies would end the business.

## The three ways to keep companies' data apart

| | Shared tables + row-level security (pool) | A schema per company (bridge) | A database or Neon project per company (silo) |
|---|---|---|---|
| **Isolation** | Every row carries `org_id`; Postgres hides other companies' rows (step 6). A missing filter is caught by RLS, but one policy mistake affects everyone. | Each company has its own tables; isolation depends on the connection's `search_path` being right on every call. | Physically separate data and, on Neon, separate compute. A leak needs the wrong connection, not a wrong row. |
| **Cost** | A few rows per company; one database for all. Close to free per company. | A set of tables per company in one database; cheap, but "thousands of schemas strain the database's own catalog" (book 19.7). | A bill per database. On Neon, an idle project scales to zero, but each needs its own Hyperdrive config and connection pool. |
| **Migrations** | One run covers every company. | One run per schema: N runs, and a half-finished run leaves companies on different versions. | One run per database; needs a runner that loops over every tenant and records each one's version. |
| **Noisy neighbours** | One company's heavy reports slow everyone; handled with per-company limits. | Same database, same compute: no better than shared tables. | Its own compute: a heavy company only slows itself. |
| **Backups and restore** | One backup; restoring one company means extracting its rows, not rolling the database back. | Neon notes it limits per-tenant point-in-time restore. | Per-company point-in-time restore and backup schedule (Neon: per project). |
| **Compliance and residency** | All companies in one region and one database. | Same. | Each database can live in the region a contract names, and be handed over or deleted whole. |

Neon's own guide recommends a project per tenant where possible. The book (19.7) says the opposite default for a product like ours: "Start every company in shared tables", and move one out "for a reason you can write down": data residency in a contract, size that slows others, or its own backup schedule.

## Decision

- **Shared tier (default): shared tables with row-level security.** Every new company starts here. It is what steps 5 and 6 built and tested: `org_id` on every row, `FORCE ROW LEVEL SECURITY`, and the company set for one transaction with `set_config('app.tenant_id', …, true)`.
- **Enterprise tier: a dedicated Neon database.** A company moves here only for a written reason: the large retailer's contract requires its own database. It gets its own Neon database, its own Hyperdrive config, and the same numbered migrations, row-level security included, so the same code and the same guard run in both.
- **No schema-per-company tier.** It costs the migration complexity of a silo with the shared compute of a pool.

## Where the server touches company data, and how each gets the company

| Place | Today (copied from step 6) | Plan for step 7 |
|---|---|---|
| Sign-in token | `org_id` and `sub` are in the signed token; `resolveIdentity` checks membership and reads the role from D1 on every request. | A `tenant` module resolves `{ orgId, userId, role, tier }` once per request; `tier` comes from a new `tenants` table. Every handler receives this context, never an ID argument. |
| Sales tools (`describe_schema`, `answer_business_question`, `compare_designs`) | `orgId` passed in; queries filter `org_id = $1` and run inside `forTenant`. | Same queries, run through the tenant router, which picks the shared or the dedicated database. The tools don't know which. |
| Order tools (`list_orders`, `get_sales_summary`, `create_order`) | Same as above. | Same as above. |
| Admin tool (`list_company_members`) | Reads D1 members for `identity.orgId`, admin only. | Joins the new company tools: `list_my_companies`, `get_company_settings`, `update_company_settings`, `invite_member`, `remove_member`. Admin checks use the role read on this request. |
| Company settings (new) | none | Stored in Neon with row-level security; cached in Workers KV under `tenantKey(ctx, "settings")` = `org:<orgId>:settings`; the cache cleared on update. |
| Resources and prompts | none registered | Any added later receives the same tenant context; a resource URI that names another company is refused. |
| Logs | Errors log only a Postgres error code, no rows. | Each log line names the company and the tool, never the token, inputs or results (book 18.12). |
| Later steps (Durable Objects, queues, Workflows, tasks, events) | none yet | `tenantObjectName(ctx)` for object names, and a `TenantEnvelope` (`{ orgId, userId, requestId }`) on every message and run, re-checked when it is handled. |

## Limits we accept

- A token speaks for one company for its whole life. To work in another company, the user reconnects and picks it; no tool switches companies.
- The server sends no email. An invitation is accepted only by a signed-in user whose **verified** email matches it (Better Auth's `requireEmailVerificationOnInvitation`). Because nothing sends a verification email yet, an operator marks an address verified by hand after checking it out of band:
  `npx cf d1 query <auth-db-id> --sql "UPDATE \"user\" SET \"emailVerified\" = 1 WHERE \"email\" = '<email>'"`.
  `invite_member` returns the link for the admin to pass on; the invitee opens it, signs in on the server's own page, and accepts.
- The company picker appears after sign-in only for a user in more than one company. It is shown on every connect, so reconnecting is how a user switches; the token that comes out speaks for the chosen company only.

## How each piece gets the company (as built)

| Piece | How |
|---|---|
| Every tool | The tenant context from `resolveTenant` (`src/tenant.ts`), built once per request from the token, with membership and role re-read from D1. |
| Sales data | `tenantRunner` (`src/tenant-router.ts`) picks the shared or dedicated Hyperdrive binding from the `tenants` table, then runs inside `forTenant`. |
| Settings | `sales.company_settings` (forced RLS) in the company's own database; cached in KV at `org:<orgId>:settings`, cleared on update. |
| Members and invitations | Written through Better Auth's database adapter with the tenant context's company; admin checked on the request. |

## Test results

To be filled in after the cross-tenant suite (instruction 7).
