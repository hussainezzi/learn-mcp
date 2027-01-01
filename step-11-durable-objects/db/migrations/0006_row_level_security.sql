-- 0006: row-level security. Postgres itself keeps each company's rows apart, as a second guard behind
-- the tools' own WHERE org_id = $1 (book lessons 19.8 and 19.9).
--
-- For every business table:
--   ENABLE  turns the policies on;
--   FORCE   applies them to the table's owner too (owners skip policies unless forced), so no role we
--           connect as can skip them by accident;
--   one policy for every role (no TO clause = PUBLIC):
--     USING      which existing rows a query may see, update or delete;
--     WITH CHECK which rows an INSERT or UPDATE may write.
--
-- current_setting('app.tenant_id', true) is the company set for the current transaction by forTenant
-- (src/db.ts) with set_config(..., true). The second argument, true, means "missing is OK": with no
-- company set it returns NULL, and org_id = NULL is never true, so the query sees nothing and may write
-- nothing. The policy fails closed.

ALTER TABLE sales.categories  ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.categories  FORCE  ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.categories
  USING      (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE sales.customers   ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.customers   FORCE  ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.customers
  USING      (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE sales.products    ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.products    FORCE  ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.products
  USING      (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE sales.orders      ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.orders      FORCE  ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.orders
  USING      (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE sales.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.order_items FORCE  ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.order_items
  USING      (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
