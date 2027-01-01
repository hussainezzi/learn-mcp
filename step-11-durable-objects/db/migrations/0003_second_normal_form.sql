-- 0003: Second normal form (2NF).
-- Rule: in a table with a composite key, every other column depends on the WHOLE key, not part of it.
-- Broken by: staging.sales_1nf has the key (order_ref, product_name), but
--   * order_date, customer_name, customer_email, customer_city depend on order_ref alone, and
--   * category depends on product_name alone.
-- Only unit_price and quantity depend on both: they describe this product in this order.
-- Fix: one table per part of the key, and the order lines keep only what needs the whole key.
--
-- Cleaning decisions, made once here instead of in every report:
--   * an order whose lines disagree on the customer's details keeps its last line's values;
--   * emails are compared in lower case (Madina.Mart@ and madina.mart@ are one address);
--   * a product filed under two categories keeps the one it has most often (Black Tea: Beverages).

CREATE TABLE staging.orders_2nf AS
SELECT DISTINCT ON (order_ref)
       order_ref, order_date, customer_name, lower(customer_email) AS customer_email, customer_city
  FROM staging.sales_1nf
 ORDER BY order_ref, row_no DESC;
ALTER TABLE staging.orders_2nf ADD PRIMARY KEY (order_ref);

CREATE TABLE staging.products_2nf AS
SELECT DISTINCT ON (product_name) product_name, category
  FROM (SELECT product_name, category, count(*) AS n FROM staging.sales_1nf GROUP BY 1, 2) c
 ORDER BY product_name, n DESC, category;
ALTER TABLE staging.products_2nf ADD PRIMARY KEY (product_name);

CREATE TABLE staging.order_lines_2nf AS
SELECT order_ref, product_name, unit_price, quantity FROM staging.sales_1nf;
ALTER TABLE staging.order_lines_2nf
  ADD PRIMARY KEY (order_ref, product_name),
  ADD FOREIGN KEY (order_ref)    REFERENCES staging.orders_2nf (order_ref),
  ADD FOREIGN KEY (product_name) REFERENCES staging.products_2nf (product_name);
