// The throwaway test Postgres (test/global-setup.ts). Test-only credentials, local to this machine.
export const TEST_DB = {
  port: 54329,
  password: "test-only-password",
  url(database: "postgres" | "app" | "runner"): string {
    return `postgresql://postgres:${this.password}@localhost:${this.port}/${database}`;
  },
};
