// Every database that holds company sales data, by the Hyperdrive binding the Worker reaches it
// through, with the .dev.vars name of its OWNER connection string (used by the migration scripts only).
// Add a line here when a new dedicated company gets its own database.
export const TENANT_DATABASES = [
  { binding: "HYPERDRIVE", label: "shared tier (Neon step-08 branch)", ownerUrlVar: "PROD_DATABASE_URL" },
  { binding: "HYPERDRIVE_ENTERPRISE", label: "dedicated: enterprise retailer (Neon stockroom-enterprise)", ownerUrlVar: "ENTERPRISE_DATABASE_URL" },
] as const;
