// Every SQL statement the sales tools can run. The model picks a question by name; it never writes SQL.
// Each query is fixed and parameterized: $1 is always the caller's company (org_id, from the verified
// token), $2 and $3 an optional date range (NULL = no limit), and $4 a row limit.

/** Revenue of one order line: the price on the day of sale times the quantity. */
const LINE_REVENUE = "i.unit_price * i.quantity";
/** Joins an order line to its order, inside one company, with the date filter. */
const LINES_IN_RANGE = `
  FROM sales.order_items i
  JOIN sales.orders o ON o.org_id = i.org_id AND o.order_id = i.order_id
 WHERE i.org_id = $1
   AND ($2::date IS NULL OR o.order_date >= $2::date)
   AND ($3::date IS NULL OR o.order_date <= $3::date)`;

export interface BusinessQuestion {
  /** What the question answers, shown to the model in the tool description. */
  summary: string;
  sql: string;
}

export const BUSINESS_QUESTIONS = {
  monthly_revenue: {
    summary: "revenue, orders and units for each month",
    sql: `SELECT to_char(date_trunc('month', o.order_date), 'YYYY-MM') AS month,
                 round(sum(${LINE_REVENUE}), 2)::float8 AS revenue,
                 count(DISTINCT o.order_id)::int AS orders,
                 sum(i.quantity)::int AS units
            ${LINES_IN_RANGE}
           GROUP BY 1 ORDER BY 1 LIMIT $4`,
  },
  top_products: {
    summary: "products ranked by revenue, with units sold",
    sql: `SELECT p.name AS product, c.name AS category,
                 round(sum(${LINE_REVENUE}), 2)::float8 AS revenue, sum(i.quantity)::int AS units
            ${LINES_IN_RANGE.replace("WHERE", `JOIN sales.products p ON p.org_id = i.org_id AND p.product_id = i.product_id
            JOIN sales.categories c ON c.org_id = p.org_id AND c.category_id = p.category_id
           WHERE`)}
           GROUP BY p.name, c.name ORDER BY revenue DESC, product LIMIT $4`,
  },
  top_customers: {
    summary: "the best customers, ranked by revenue, with their order count",
    sql: `SELECT cu.name AS customer, cu.city,
                 round(sum(${LINE_REVENUE}), 2)::float8 AS revenue, count(DISTINCT o.order_id)::int AS orders
            ${LINES_IN_RANGE.replace("WHERE", `JOIN sales.customers cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
           WHERE`)}
           GROUP BY cu.name, cu.city ORDER BY revenue DESC, customer LIMIT $4`,
  },
  revenue_by_category: {
    summary: "revenue and units for each product category",
    sql: `SELECT c.name AS category, round(sum(${LINE_REVENUE}), 2)::float8 AS revenue, sum(i.quantity)::int AS units
            ${LINES_IN_RANGE.replace("WHERE", `JOIN sales.products p ON p.org_id = i.org_id AND p.product_id = i.product_id
            JOIN sales.categories c ON c.org_id = p.org_id AND c.category_id = p.category_id
           WHERE`)}
           GROUP BY c.name ORDER BY revenue DESC, category LIMIT $4`,
  },
  revenue_by_city: {
    summary: "revenue for each city, by the customer's current city",
    sql: `SELECT cu.city, round(sum(${LINE_REVENUE}), 2)::float8 AS revenue, count(DISTINCT cu.customer_id)::int AS customers
            ${LINES_IN_RANGE.replace("WHERE", `JOIN sales.customers cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
           WHERE`)}
           GROUP BY cu.city ORDER BY revenue DESC, city LIMIT $4`,
  },
  average_order_value: {
    summary: "the number of orders, total revenue and the average order value",
    sql: `SELECT count(*)::int AS orders, round(coalesce(sum(total), 0), 2)::float8 AS revenue,
                 round(coalesce(avg(total), 0), 2)::float8 AS average_order_value
            FROM (SELECT o.order_id, sum(${LINE_REVENUE}) AS total ${LINES_IN_RANGE} GROUP BY o.order_id) per_order
           LIMIT $4`,
  },
  orders_per_customer: {
    summary: "how often each customer orders: order count, first and last order date",
    sql: `SELECT cu.name AS customer, count(o.order_id)::int AS orders,
                 to_char(min(o.order_date), 'YYYY-MM-DD') AS first_order, to_char(max(o.order_date), 'YYYY-MM-DD') AS last_order
            FROM sales.customers cu
            JOIN sales.orders o ON o.org_id = cu.org_id AND o.customer_id = cu.customer_id
           WHERE cu.org_id = $1
             AND ($2::date IS NULL OR o.order_date >= $2::date)
             AND ($3::date IS NULL OR o.order_date <= $3::date)
           GROUP BY cu.name ORDER BY orders DESC, customer LIMIT $4`,
  },
  products_never_sold: {
    summary: "catalog products with no sales in the period (the flat sheet could not even store these)",
    sql: `SELECT p.name AS product, c.name AS category, p.list_price::float8 AS list_price
            FROM sales.products p
            JOIN sales.categories c ON c.org_id = p.org_id AND c.category_id = p.category_id
           WHERE p.org_id = $1
             AND NOT EXISTS (SELECT 1 FROM sales.order_items i
                               JOIN sales.orders o ON o.org_id = i.org_id AND o.order_id = i.order_id
                              WHERE i.org_id = p.org_id AND i.product_id = p.product_id
                                AND ($2::date IS NULL OR o.order_date >= $2::date)
                                AND ($3::date IS NULL OR o.order_date <= $3::date))
           ORDER BY product LIMIT $4`,
  },
  inactive_customers: {
    summary: "customers with no order in the 90 days before the end of the period (or their latest order)",
    sql: `WITH last_orders AS (
            SELECT cu.name AS customer, cu.city, max(o.order_date) AS last_order
              FROM sales.customers cu
              JOIN sales.orders o ON o.org_id = cu.org_id AND o.customer_id = cu.customer_id
             WHERE cu.org_id = $1
               AND ($2::date IS NULL OR o.order_date >= $2::date)
               AND ($3::date IS NULL OR o.order_date <= $3::date)
             GROUP BY cu.name, cu.city)
          SELECT customer, city, to_char(last_order, 'YYYY-MM-DD') AS last_order
            FROM last_orders
           WHERE last_order < coalesce($3::date, (SELECT max(order_date) FROM sales.orders WHERE org_id = $1)) - 90
           ORDER BY last_order, customer LIMIT $4`,
  },
  price_changes: {
    summary: "products sold at more than one price, with today's list price (each sale keeps its own price)",
    sql: `SELECT p.name AS product, p.list_price::float8 AS list_price,
                 array_agg(DISTINCT i.unit_price::float8 ORDER BY i.unit_price::float8) AS prices_charged
            ${LINES_IN_RANGE.replace("WHERE", `JOIN sales.products p ON p.org_id = i.org_id AND p.product_id = i.product_id
           WHERE`)}
           GROUP BY p.name, p.list_price HAVING count(DISTINCT i.unit_price) > 1 ORDER BY product LIMIT $4`,
  },
} as const satisfies Record<string, BusinessQuestion>;

export type BusinessQuestionName = keyof typeof BUSINESS_QUESTIONS;

/**
 * compare_designs: the same question asked of the original spreadsheet (staging.flat_sales, the demo
 * import) and of the normalized tables for the caller's company. `flat` takes no parameters; `normalized`
 * takes $1 = org_id.
 */
export const DESIGN_COMPARISONS = {
  customer_cities: {
    summary: "each customer's city: the flat sheet can hold several, the customers table holds one",
    flat: `SELECT customer_name AS customer, array_agg(DISTINCT customer_city ORDER BY customer_city) AS cities,
                  count(*)::int AS rows_repeating_it
             FROM staging.flat_sales GROUP BY customer_name ORDER BY customer_name`,
    normalized: `SELECT name AS customer, ARRAY[city] AS cities FROM sales.customers WHERE org_id = $1 ORDER BY name`,
    key: "customer",
    values: "cities",
  },
  customer_emails: {
    summary: "each customer's email address, as typed in each design",
    flat: `SELECT customer_name AS customer, array_agg(DISTINCT customer_email ORDER BY customer_email) AS emails,
                  count(*)::int AS rows_repeating_it
             FROM staging.flat_sales GROUP BY customer_name ORDER BY customer_name`,
    normalized: `SELECT name AS customer, ARRAY[email] AS emails FROM sales.customers WHERE org_id = $1 ORDER BY name`,
    key: "customer",
    values: "emails",
  },
  product_categories: {
    summary: "each product's category: list cells and retyped names give the flat sheet several",
    flat: `SELECT product_name AS product, array_agg(DISTINCT category ORDER BY category) AS categories,
                  count(*)::int AS rows_repeating_it
             FROM staging.flat_sales GROUP BY product_name ORDER BY product_name`,
    normalized: `SELECT p.name AS product, ARRAY[c.name] AS categories
                   FROM sales.products p JOIN sales.categories c ON c.org_id = p.org_id AND c.category_id = p.category_id
                  WHERE p.org_id = $1 ORDER BY p.name`,
    key: "product",
    values: "categories",
  },
  revenue_by_city: {
    summary: "revenue per city: the flat sheet splits a customer who moved, and can't add up its list cells",
    flat: `SELECT customer_city AS city,
                  round(sum(CASE WHEN unit_price ~ '^[0-9.]+$' THEN unit_price::numeric * quantity::int END), 2)::float8 AS revenue,
                  count(*) FILTER (WHERE unit_price !~ '^[0-9.]+$')::int AS rows_that_cannot_be_summed
             FROM staging.flat_sales GROUP BY customer_city ORDER BY customer_city`,
    normalized: `SELECT cu.city, round(sum(i.unit_price * i.quantity), 2)::float8 AS revenue, 0 AS rows_that_cannot_be_summed
                   FROM sales.order_items i
                   JOIN sales.orders o     ON o.org_id = i.org_id AND o.order_id = i.order_id
                   JOIN sales.customers cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
                  WHERE i.org_id = $1 GROUP BY cu.city ORDER BY cu.city`,
    key: "city",
    values: null,
  },
} as const;

export type DesignComparisonName = keyof typeof DESIGN_COMPARISONS;

/**
 * describe_schema: the sales tables' columns, primary keys and foreign keys, read from the catalog,
 * plus how many rows the caller's company has in each. No sample rows, so the result stays small.
 */
export const SCHEMA_COLUMNS_SQL = `
  SELECT c.table_name, c.column_name, c.data_type, c.is_nullable = 'NO' AS not_null
    FROM information_schema.columns c
   WHERE c.table_schema = 'sales'
   ORDER BY c.table_name, c.ordinal_position`;

export const SCHEMA_KEYS_SQL = `
  SELECT rel.relname::text AS table_name, con.contype AS kind,
         array_agg(att.attname::text ORDER BY k.ord) AS columns,
         ref.relname::text AS references_table
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace ns ON ns.oid = rel.relnamespace
    LEFT JOIN pg_class ref ON ref.oid = con.confrelid
    CROSS JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attnum = k.attnum
   WHERE ns.nspname = 'sales' AND con.contype IN ('p', 'f', 'u')
   GROUP BY rel.relname, con.conname, con.contype, ref.relname
   ORDER BY rel.relname, con.contype, con.conname`;

export const SCHEMA_ROW_COUNTS_SQL = `
  SELECT 'categories' AS table_name, count(*)::int AS rows FROM sales.categories WHERE org_id = $1
  UNION ALL SELECT 'customers',   count(*)::int FROM sales.customers   WHERE org_id = $1
  UNION ALL SELECT 'products',    count(*)::int FROM sales.products    WHERE org_id = $1
  UNION ALL SELECT 'orders',      count(*)::int FROM sales.orders      WHERE org_id = $1
  UNION ALL SELECT 'order_items', count(*)::int FROM sales.order_items WHERE org_id = $1`;
