// SQL for the order tools (src/order-tools.ts). Fixed and parameterized: the model never writes SQL,
// and $1 is always the caller's company (org_id, from the verified token).

/**
 * One page of orders, newest first, with each order's customer, line count and total.
 *
 * Parameters:
 *   $1 org_id         the caller's company
 *   $2 from, $3 to    optional date range (NULL = no limit on that side)
 *   $4 customer       optional exact customer name, case-insensitive (NULL = any customer)
 *   $5 product        optional product name: only orders that contain it (NULL = any product)
 *   $6 cursor date,   the (order_date, order_id) of the last row on the previous page;
 *   $7 cursor id      NULL on the first page
 *   $8 limit          rows to return (the tool asks for one extra, to learn if there is a next page)
 */
export const LIST_ORDERS_SQL = `
  SELECT o.order_id::text                              AS order_id,   -- bigint as text: JSON-safe
         o.order_ref,
         to_char(o.order_date, 'YYYY-MM-DD')           AS order_date,
         cu.name                                       AS customer,
         count(*)::int                                 AS lines,      -- one row per order line
         round(sum(i.unit_price * i.quantity), 2)::float8 AS total    -- the price on the day of sale
    FROM sales.orders o
    JOIN sales.customers cu   ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
    JOIN sales.order_items i  ON i.org_id = o.org_id AND i.order_id = o.order_id
   WHERE o.org_id = $1
     AND ($2::date IS NULL OR o.order_date >= $2::date)
     AND ($3::date IS NULL OR o.order_date <= $3::date)
     AND ($4::text IS NULL OR lower(cu.name) = lower($4::text))
     AND ($5::text IS NULL OR EXISTS (                -- the order has a line for that product
           SELECT 1
             FROM sales.order_items pi
             JOIN sales.products p ON p.org_id = pi.org_id AND p.product_id = pi.product_id
            WHERE pi.org_id = o.org_id AND pi.order_id = o.order_id
              AND lower(p.name) = lower($5::text)))
     -- Keyset pagination: only rows that sort after the previous page's last row.
     -- (a, b) < (x, y) compares like a dictionary: by a first, then by b when a is equal.
     AND ($6::date IS NULL OR (o.order_date, o.order_id) < ($6::date, $7::bigint))
   GROUP BY o.order_id, o.order_ref, o.order_date, cu.name
   ORDER BY o.order_date DESC, o.order_id DESC                       -- the same order the cursor uses
   LIMIT $8`;

/** The customer with this exact name (any case) in the caller's company. $1 org_id, $2 name. */
export const FIND_CUSTOMER_SQL = `
  SELECT customer_id::text AS customer_id, name
    FROM sales.customers
   WHERE org_id = $1 AND lower(name) = lower($2)`;

/** The products with these names (any case) in the caller's company. $1 org_id, $2 lower-case names. */
export const FIND_PRODUCTS_SQL = `
  SELECT product_id::text AS product_id, name, list_price::float8 AS list_price
    FROM sales.products
   WHERE org_id = $1 AND lower(name) = ANY($2::text[])`;

/** Adds the order header and returns its new id. $1 org_id, $2 order_ref, $3 order_date, $4 customer_id. */
export const INSERT_ORDER_SQL = `
  INSERT INTO sales.orders (org_id, order_ref, order_date, customer_id)
  VALUES ($1, $2, $3::date, $4::bigint)
  RETURNING order_id::text AS order_id`;

/**
 * Adds every line of the order at once. unit_price is copied from the product's list price right now:
 * the price on the day of sale, kept on the line on purpose (step 5), so later price changes don't
 * rewrite old orders. $1 org_id, $2 order_id, $3 product ids, $4 quantities (same order as $3).
 */
export const INSERT_ORDER_ITEMS_SQL = `
  INSERT INTO sales.order_items (org_id, order_id, product_id, quantity, unit_price)
  SELECT $1, $2::bigint, p.product_id, line.quantity, p.list_price
    FROM unnest($3::bigint[], $4::int[]) AS line(product_id, quantity)   -- the two lists, side by side
    JOIN sales.products p ON p.org_id = $1 AND p.product_id = line.product_id
  RETURNING product_id::text AS product_id, quantity, unit_price::float8 AS unit_price`;
