// The throwaway test Postgres (test/global-setup.ts). Test-only credentials, local to this machine.
export const TEST_DB = {
  port: 54329,
  password: "test-only-password", // the postgres superuser's password inside the container
  ownerPassword: "test-only-owner-password", // app_owner: owns the app database, like neondb_owner on Neon
  connectorPassword: "test-only-connector-password", // stockroom_app's password, set by global-setup
  /** The superuser: sets up databases and plants bugs. It bypasses row-level security. */
  url(database: "postgres" | "app" | "runner" | "dedicated"): string {
    return `postgresql://postgres:${this.password}@localhost:${this.port}/${database}`;
  },
  /** The owner, a normal role (not a superuser) that runs the migrations, as on Neon. */
  ownerUrl(database: "app" | "dedicated" = "app"): string {
    return `postgresql://app_owner:${this.ownerPassword}@localhost:${this.port}/${database}`;
  },
  /** The least-privilege connector role (migration 0005): what the Worker logs in as. */
  connectorUrl(database: "app" | "dedicated" = "app"): string {
    return `postgresql://stockroom_app:${this.connectorPassword}@localhost:${this.port}/${database}`;
  },
};
