-- 0011: each company's sales playbook (step 10): its monthly sales target, its product terms and its
-- sign-off steps, which the server renders into that company's company-playbook skill.
-- Stored as plain data with tight limits, and guarded by the same forced row-level security as the
-- sales tables, so a company can read and change only its own row. No row yet: no playbook skill.

CREATE TABLE sales.company_playbooks (
  org_id               text PRIMARY KEY,
  monthly_sales_target numeric(14,2) CHECK (monthly_sales_target > 0),          -- Pakistani rupees; NULL: no target
  product_terms        text NOT NULL DEFAULT '' CHECK (length(product_terms) <= 500),
  signoff_steps        text[] NOT NULL DEFAULT '{}' CHECK (cardinality(signoff_steps) <= 5),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE sales.company_playbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.company_playbooks FORCE  ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.company_playbooks
  USING      (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

-- The connector may read and write rows (never TRUNCATE: that ignores row-level security).
GRANT SELECT, INSERT, UPDATE, DELETE ON sales.company_playbooks TO stockroom_app;
REVOKE TRUNCATE ON sales.company_playbooks FROM stockroom_app, PUBLIC, CURRENT_USER;
