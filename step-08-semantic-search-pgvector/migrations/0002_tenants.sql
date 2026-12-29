-- Which database each company's sales data lives in (TENANCY.md). Kept in D1 beside the companies
-- and members, so the tier is read in the same per-request lookup as the membership.
-- A company with no row here is on the shared tier: the shared Neon database, with row-level security.
create table "tenants" (
  "org_id" text not null primary key references "organization" ("id") on delete cascade,
  "tier" text not null check ("tier" in ('shared', 'dedicated')),
  -- The Worker's Hyperdrive binding for this company's database, e.g. HYPERDRIVE_ENTERPRISE.
  -- Required for a dedicated company, and only for one.
  "database_binding" text check ("database_binding" glob 'HYPERDRIVE_[A-Z0-9]*'),
  check (("tier" = 'dedicated') = ("database_binding" is not null))
);
