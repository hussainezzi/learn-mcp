Live MCP URL: https://learn-mcp-step-05.hussainezzi03-5ba.workers.dev/mcp

# Step 05 notes: a sales database in Neon, normalized to 3NF

The step 4 server, now with a real business database. Sign-in stays in D1 (Better Auth). The KV notes are gone. Stockroom's sales now live in Neon Postgres (project `hussain-ezzi-database`, branch `step-05`, experiments on its child branch `dev`), designed from a messy spreadsheet through 1NF, 2NF and 3NF.

## How the database is built

Numbered SQL files in `db/migrations/`, applied once and in order by `npm run db:migrate` (`scripts/migrate.ts`):

| File | What it does |
|---|---|
| `0000_schemas.sql` | Creates our own schemas: `staging` (the spreadsheet and the steps in between) and `sales` (the final design) |
| `0001_staging_flat_sales.sql` | The spreadsheet as it arrives: 401 rows, 166 orders, 2026 |
| `0002_first_normal_form.sql` | 1NF: one value per cell |
| `0003_second_normal_form.sql` | 2NF: every column depends on the whole key |
| `0004_third_normal_form.sql` | 3NF: the `sales` tables, owned by a company, with constraints, plus the demo company's data |

The runner records each file in `public.schema_migrations` with a checksum. Each file runs in a transaction, so a failed file leaves nothing behind. If a file that already ran is edited, the runner stops: you add a new migration instead.

`npm run db:seed -- <orgId>` copies the demo company's data into your own company, so your signed-in account sees it.

## Tables, rows and keys (with what we created)

- A **table** holds one kind of thing: `sales.customers` holds customers.
- A **row** is one of them: Ali Traders is one row in `sales.customers`.
- A **primary key** identifies one row: `(org_id, customer_id)`. No two rows can share it.
- A **foreign key** points at a row in another table: `sales.orders (org_id, customer_id)` must match a customer. The database refuses an order for a customer who doesn't exist, and refuses to delete a customer who still has orders.
- **One-to-many:** one customer has many orders, and one order has many order items.
- **Many-to-many:** orders and products. One order has many products, and one product is in many orders. `order_items` is the junction table between them, one row per pair.

## The flat spreadsheet and its anomalies

`staging.flat_sales` has one row per order line. Every row repeats the customer's name, email and city and the product's name, category and price. Queries on the `dev` branch showed:

| Anomaly | What happened in the data |
|---|---|
| **Update** | Ali Traders moved from Lahore to Islamabad in August. Only 5 rows were updated, and 39 still say Lahore, including an order on 7 November. Black Tea 950g is "Beverages" on 20 rows and "Drinks" on 4. Madina Mart's email has two spellings. |
| **Insert** | A new product that hasn't sold yet (Mustard Oil 1L) can only be added with a fake row: no order, date or customer. |
| **Delete** | Gwadar Port Supplies is in one row. Deleting that order deletes the customer, their city and their email. The same goes for Saffron 1g as a product. |

## 1NF: one value per cell

- **Rule.** Every cell holds one value, and there are no repeating groups.
- **What broke it.** 11 rows had several products in `product_name` (`'Cooking Oil 3L, Daal Masoor 1kg, Iodized Salt 800g, Sugar 5kg'`), with matching lists in `unit_price` and `quantity` (`'2400, 390, 65, 750'`). So price and quantity had to be text.
- **Fix (`0002`).** `unnest()` walks the three lists side by side and turns each product into its own row. Price becomes `numeric` and quantity becomes `int`. A list row's category cell was a list too, so each split product takes the category it has on its own rows.
- **Result.** `staging.sales_1nf`, 428 rows, keyed by `(order_ref, product_name)`.

## 2NF: every column depends on the whole key

- **Rule.** With a composite key, every other column depends on the whole key, not part of it.
- **What broke it.** The key is `(order_ref, product_name)`, but:
  - `order_date`, `customer_name`, `customer_email` and `customer_city` depend on `order_ref` alone;
  - `category` depends on `product_name` alone.

  Only `unit_price` and `quantity` describe *this product in this order*.
- **Fix (`0003`).** Three tables, one for each part of the key:
  - `staging.orders_2nf`, keyed by `order_ref`;
  - `staging.products_2nf`, keyed by `product_name`;
  - `staging.order_lines_2nf`, keyed by `(order_ref, product_name)`, with foreign keys to the other two.
- **Cleaning decisions,** made once here rather than in every report:
  - emails compared in lower case;
  - a product's most frequent category wins (Black Tea: Beverages);
  - an order's last line wins if its lines disagree.

## 3NF: no column depends on another non-key column

- **Rule.** Every non-key column depends on the key, the whole key, and nothing but the key.
- **What broke it.** In `orders_2nf`, `customer_email` and `customer_city` depend on `customer_name`, which isn't the key. So the city is repeated on every order, and that's exactly how Ali Traders ended up with two. The category name was also repeated on every product.
- **Fix (`0004`).** `customers` and `categories` get their own tables. A customer's current details come from their latest order, so Ali Traders is in Islamabad, once.
- **Final tables:** `categories`, `customers`, `products`, `orders` and `order_items`, all in the `sales` schema.

## The copy we keep on purpose

`order_items.unit_price` repeats a price that 3NF would move to `products`. It stays, because it's a different fact: **the price on the day of sale**. Cooking Oil 3L went from 2,400 to 2,550 in July. If invoices read the price from `products`, every order from the spring would quietly change. `products.list_price` is today's catalog price (2,550). The order lines keep both 2,400 and 2,550.

## Companies in every key, and the constraints

- **Every table has `org_id`, part of every primary key.** For example, `orders` has the key `(org_id, order_id)`, and `order_items` has `(org_id, order_id, product_id)`.
- **Every foreign key includes `org_id`.** So an order of company A can't point at a customer of company B. The test inserts exactly that, and Postgres refuses it.
- **NOT NULL** on every column that must have a value.
- **CHECK:** `quantity > 0`, `unit_price >= 0` and `list_price > 0`; names not blank; emails lower-case and containing an `@`.
- **UNIQUE:** a company's category and product names, customer emails and order references.
- **No `ON DELETE CASCADE`:** deleting a customer who has orders is refused, so order history is never lost.
- **The sample data** is loaded into the company `demo`.

Checked: both designs have 428 lines and Rs 6,514,905 in revenue.

## ER diagram

```mermaid
erDiagram
    categories ||--o{ products : "groups"
    customers  ||--o{ orders : "places"
    orders     ||--|{ order_items : "contains"
    products   ||--o{ order_items : "sold as"

    categories {
        text   org_id PK
        bigint category_id PK
        text   name "UNIQUE per company"
    }
    customers {
        text   org_id PK
        bigint customer_id PK
        text   name
        text   email "UNIQUE per company, lower case"
        text   city
    }
    products {
        text    org_id PK
        bigint  product_id PK
        text    name "UNIQUE per company"
        bigint  category_id FK
        numeric list_price "today's price, > 0"
    }
    orders {
        text   org_id PK
        bigint order_id PK
        text   order_ref "UNIQUE per company"
        date   order_date
        bigint customer_id FK
    }
    order_items {
        text    org_id PK
        bigint  order_id PK
        bigint  product_id PK
        int     quantity "> 0"
        numeric unit_price "price on the day of sale (a copy on purpose)"
    }
```

Every foreign key includes `org_id`, so each arrow stays inside one company.

## Tests

`npm test` runs against a real, throwaway Postgres 17 in Docker (`test/global-setup.ts`), never a mock, with Docker Desktop running. 42 tests cover:
- the migration runner: it applies files in order, skips them the second time, refuses an edited file, and rolls back a broken one;
- the normalized data: totals match the flat sheet, each fact is stored once, and the sale price is kept;
- the constraints: a negative quantity, a missing customer, deleting a customer's history and a cross-company link are all refused;
- the seed script;
- the three sales tools: right numbers, a refused bad question or date range, and tenant isolation (a new company sees zero rows, and no tool takes a company ID);
- the step 4 sign-in and role tests.

## Results

Deployed at https://learn-mcp-step-05.hussainezzi03-5ba.workers.dev/mcp, backed by the Neon `step-05` branch. All migrations are applied, and the signed-in company is seeded with the 166 sample orders.

- `npm test`: 42 of 42 pass (4 files) against a real Postgres 17 in Docker. `tsc` is clean.
- An unauthenticated `POST /mcp` returns 401. Sign-in goes through Better Auth (OAuth 2.1).

**Claude** (`claude-sign-in.png`, `claude.png`): signed in through OAuth. Asked "Explain how my sales database is designed", Claude called `describe_schema`. It explained the five 3NF tables with their real row counts (categories 6, customers 11, products 15, …), each table's primary and foreign keys, and the one-to-many links.

![Claude sign-in](claude-sign-in.png)
![Claude explaining the schema](claude.png)

**ChatGPT** (`chatgpt.png`): in developer mode, connected with OAuth. Asked for this month's sales report, ChatGPT called `answer_business_question` with a December date range. It reported December 2026: PKR 257,980 revenue, 9 orders, 168 units, and an average order of PKR 28,664.44.

![ChatGPT sales report](chatgpt.png)

## Practice answers


## Reflection
This is a revolutionary step for me. As i moved from a simple library database to a full relational database , that supports multitenancy at foolproof level ,with its row level secrurity ,as each table has a org_id field in it. The three normalization layers taught me how to turn a messy data from a client into a systematic database , able to be queired. I recently studied that in my datawarehousing course in virtual university , so i have got a hands on experince in applying it. What i found hard was to comprehend the transformtion of tables as i didnt have before and after view. But i will in the next level , see the comparative ER diagrams provided by the mermaid desgins to comprehend how each step works.
