// npm run db:seed -- <orgId>: copies the demo company's sales data into your own company, so your
// signed-in account sees it. Find your company ID (your org_id) with:
//   npx wrangler d1 execute learn-mcp-step-05-auth --remote --command \
//     "SELECT m.organizationId FROM member m JOIN user u ON u.id = m.userId WHERE u.email = 'you@example.com'"
import { Client } from "pg";
import { databaseUrl } from "./database-url";
import { seedCompany } from "./seed";

const orgId = process.argv[2];
if (!orgId) {
  console.error("Usage: npm run db:seed -- <orgId>");
  process.exit(1);
}

const client = new Client({ connectionString: databaseUrl() });
client.on("error", (err) => console.error("Postgres connection error:", err.message));
try {
  await client.connect();
  const orders = await seedCompany(client, orgId);
  console.log(`Company ${orgId} now has ${orders} orders.`);
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
