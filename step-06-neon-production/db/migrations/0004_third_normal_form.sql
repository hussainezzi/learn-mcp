-- 0004: Third normal form (3NF), the design the tools read.
-- Rule: no column depends on another non-key column; each fact is stored once, in the table it describes.
-- Broken by: in staging.orders_2nf, customer_email and customer_city depend on customer_name, not on
-- order_ref, so a customer's city is repeated on every order (and Ali Traders still had two).
-- The category name is also repeated on every product. Fix: customers and categories get their own tables.
--
-- Every row is owned by a company (org_id, the tenant from step 4), and the company is part of every
-- key: primary keys are (org_id, id) and foreign keys include org_id, so a row can never point at
-- another company's row. Constraints enforce the rules for every writer, not just our tools.
--
-- A copy on purpose: order_items.unit_price repeats a price, which 3NF would move to products. It stays,
-- because it is a different fact: the price on the day of sale. Cooking Oil went from 2,400 to 2,550 in
-- July, and last spring's invoices must not change. products.list_price is today's catalog price.

CREATE TABLE sales.categories (
  org_id      text   NOT NULL,
  category_id bigint GENERATED ALWAYS AS IDENTITY,
  name        text   NOT NULL CHECK (length(trim(name)) > 0),
  PRIMARY KEY (org_id, category_id),
  UNIQUE (org_id, name)
);

CREATE TABLE sales.customers (
  org_id      text   NOT NULL,
  customer_id bigint GENERATED ALWAYS AS IDENTITY,
  name        text   NOT NULL CHECK (length(trim(name)) > 0),
  email       text   NOT NULL CHECK (email = lower(email) AND email LIKE '%_@_%'),
  city        text   NOT NULL,
  PRIMARY KEY (org_id, customer_id),
  UNIQUE (org_id, email)
);

CREATE TABLE sales.products (
  org_id      text          NOT NULL,
  product_id  bigint        GENERATED ALWAYS AS IDENTITY,
  name        text          NOT NULL CHECK (length(trim(name)) > 0),
  category_id bigint        NOT NULL,
  list_price  numeric(10,2) NOT NULL CHECK (list_price > 0),
  PRIMARY KEY (org_id, product_id),
  UNIQUE (org_id, name),
  FOREIGN KEY (org_id, category_id) REFERENCES sales.categories (org_id, category_id)
);

CREATE TABLE sales.orders (
  org_id      text   NOT NULL,
  order_id    bigint GENERATED ALWAYS AS IDENTITY,
  order_ref   text   NOT NULL,
  order_date  date   NOT NULL,
  customer_id bigint NOT NULL,
  PRIMARY KEY (org_id, order_id),
  UNIQUE (org_id, order_ref),
  -- No ON DELETE CASCADE: deleting a customer who has orders is refused, so history is never lost.
  FOREIGN KEY (org_id, customer_id) REFERENCES sales.customers (org_id, customer_id)
);

CREATE TABLE sales.order_items (
  org_id     text          NOT NULL,
  order_id   bigint        NOT NULL,
  product_id bigint        NOT NULL,
  quantity   int           NOT NULL CHECK (quantity > 0),
  unit_price numeric(10,2) NOT NULL CHECK (unit_price >= 0),  -- the copy on purpose
  PRIMARY KEY (org_id, order_id, product_id),
  FOREIGN KEY (org_id, order_id)   REFERENCES sales.orders (org_id, order_id),
  FOREIGN KEY (org_id, product_id) REFERENCES sales.products (org_id, product_id)
);

-- The foreign keys' lookups and the tools' date filters.
CREATE INDEX ON sales.products    (org_id, category_id);
CREATE INDEX ON sales.orders      (org_id, customer_id);
CREATE INDEX ON sales.orders      (org_id, order_date);
CREATE INDEX ON sales.order_items (org_id, product_id);

-- Load the cleaned sample data into the demo company. scripts/seed-company.ts copies it into a real one.
INSERT INTO sales.categories (org_id, name)
SELECT DISTINCT 'demo', category FROM staging.products_2nf;

-- A customer's current details are the ones on their latest order (Ali Traders: Islamabad).
INSERT INTO sales.customers (org_id, name, email, city)
SELECT DISTINCT ON (customer_name) 'demo', customer_name, customer_email, customer_city
  FROM staging.orders_2nf
 ORDER BY customer_name, order_date DESC, order_ref DESC;

-- Today's catalog price is the price on the product's latest sale.
INSERT INTO sales.products (org_id, name, category_id, list_price)
SELECT DISTINCT ON (p.product_name) 'demo', p.product_name, c.category_id, l.unit_price
  FROM staging.products_2nf p
  JOIN sales.categories c     ON c.org_id = 'demo' AND c.name = p.category
  JOIN staging.order_lines_2nf l ON l.product_name = p.product_name
  JOIN staging.orders_2nf o   ON o.order_ref = l.order_ref
 ORDER BY p.product_name, o.order_date DESC, o.order_ref DESC;

INSERT INTO sales.orders (org_id, order_ref, order_date, customer_id)
SELECT 'demo', o.order_ref, o.order_date, c.customer_id
  FROM staging.orders_2nf o
  JOIN sales.customers c ON c.org_id = 'demo' AND c.name = o.customer_name
 ORDER BY o.order_ref;

INSERT INTO sales.order_items (org_id, order_id, product_id, quantity, unit_price)
SELECT 'demo', o.order_id, p.product_id, l.quantity, l.unit_price
  FROM staging.order_lines_2nf l
  JOIN sales.orders   o ON o.org_id = 'demo' AND o.order_ref = l.order_ref
  JOIN sales.products p ON p.org_id = 'demo' AND p.name = l.product_name;
