-- 0002: First normal form (1NF).
-- Rule: every cell holds one value, and there are no repeating groups.
-- Broken by: 11 rows of staging.flat_sales put several products in one cell, with matching lists in
-- unit_price and quantity ('2400, 390, 65'). Because of them, price and quantity had to be text.
-- Fix: split each list into one row per product, and give every column a real type.
-- A row is now identified by (order_ref, product_name): one product appears once per order.
CREATE TABLE staging.sales_1nf AS
WITH split AS (
  SELECT f.row_no, f.order_ref, f.order_date, f.customer_name, f.customer_email, f.customer_city,
         f.category, f.product_name LIKE '%,%' AS was_list,
         u.product, u.price, u.qty
    FROM staging.flat_sales f,
         -- unnest() over three arrays walks them side by side: product 1 with price 1 and quantity 1.
         unnest(string_to_array(f.product_name, ', '),
                string_to_array(f.unit_price,  ', '),
                string_to_array(f.quantity,    ', ')) AS u(product, price, qty)
)
SELECT row_no, order_ref, order_date, customer_name, customer_email, customer_city,
       product AS product_name,
       -- A list row's category cell was a list too ("Oils, Pulses"), so take the category that
       -- product has on its own rows instead.
       CASE WHEN was_list THEN (
              SELECT s.category FROM staging.flat_sales s
               WHERE s.product_name = split.product
               GROUP BY s.category ORDER BY count(*) DESC, s.category LIMIT 1)
            ELSE category END AS category,
       price::numeric(10, 2) AS unit_price,
       qty::int              AS quantity
  FROM split;

ALTER TABLE staging.sales_1nf
  ALTER COLUMN order_ref     SET NOT NULL,
  ALTER COLUMN order_date    SET NOT NULL,
  ALTER COLUMN customer_name SET NOT NULL,
  ALTER COLUMN product_name  SET NOT NULL,
  ALTER COLUMN unit_price    SET NOT NULL,
  ALTER COLUMN quantity      SET NOT NULL,
  ADD PRIMARY KEY (order_ref, product_name);
