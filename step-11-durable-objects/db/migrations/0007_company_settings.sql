-- 0007: each company's own settings (book lesson 19.11: per-company rules without per-company code).
-- One row per company, guarded by the same forced row-level security as the sales tables, so a
-- company can read and change only its own row. No row yet means the defaults below.

CREATE TABLE sales.company_settings (
  org_id            text PRIMARY KEY,
  currency          char(3)       NOT NULL DEFAULT 'PKR' CHECK (currency ~ '^[A-Z]{3}$'),   -- ISO 4217 code
  fiscal_year_start smallint      NOT NULL DEFAULT 7 CHECK (fiscal_year_start BETWEEN 1 AND 12), -- month; 7 = July
  sales_threshold   numeric(14,2) NOT NULL DEFAULT 100000 CHECK (sales_threshold >= 0),    -- an order this big is "large"
  updated_at        timestamptz   NOT NULL DEFAULT now()
);

ALTER TABLE sales.company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.company_settings FORCE  ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.company_settings
  USING      (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

-- The connector may read and write rows (never TRUNCATE: that ignores row-level security).
GRANT SELECT, INSERT, UPDATE, DELETE ON sales.company_settings TO stockroom_app;
REVOKE TRUNCATE ON sales.company_settings FROM stockroom_app, PUBLIC, CURRENT_USER;
