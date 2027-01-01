// Generates db/migrations/0001_staging_flat_sales.sql: a year of Stockroom's sales as the messy
// spreadsheet it arrives in. Seeded, so it produces the same file every time. Once the migration
// has been applied anywhere, never regenerate it: add a new numbered migration instead.
//
//   npx tsx scripts/generate-flat-sales.ts
import { writeFileSync } from "node:fs";

/** A small seeded random generator (mulberry32), so the output never changes. */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(20260101);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
const between = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));

interface Customer { name: string; email: string; city: string }
interface Product { name: string; category: string; price: number }

const CUSTOMERS: Customer[] = [
  { name: "Ali Traders", email: "orders@alitraders.pk", city: "Lahore" },
  { name: "Karachi Foods", email: "buying@karachifoods.pk", city: "Karachi" },
  { name: "Madina Mart", email: "madina.mart@gmail.com", city: "Faisalabad" },
  { name: "Hassan General Store", email: "hassan.store@yahoo.com", city: "Multan" },
  { name: "Green Valley Grocers", email: "info@greenvalley.pk", city: "Islamabad" },
  { name: "Quetta Wholesale", email: "accounts@quettawholesale.pk", city: "Quetta" },
  { name: "Sialkot Super Store", email: "sss@sialkotstore.pk", city: "Sialkot" },
  { name: "Peshawar Bazaar Co", email: "contact@peshawarbazaar.pk", city: "Peshawar" },
  { name: "Riverside Cash & Carry", email: "purchase@riverside.pk", city: "Hyderabad" },
  { name: "Noor Kiryana", email: "noor.kiryana@gmail.com", city: "Rawalpindi" },
];
// Bought once, in March, and never again: deleting that one row deletes the customer (delete anomaly).
const ONE_TIME_CUSTOMER: Customer = { name: "Gwadar Port Supplies", email: "gps@gwadarport.pk", city: "Gwadar" };

const PRODUCTS: Product[] = [
  { name: "Basmati Rice 5kg", category: "Grains", price: 2150 },
  { name: "Sella Rice 10kg", category: "Grains", price: 3900 },
  { name: "Chakki Atta 10kg", category: "Grains", price: 1650 },
  { name: "Daal Chana 1kg", category: "Pulses", price: 420 },
  { name: "Daal Masoor 1kg", category: "Pulses", price: 390 },
  { name: "Cooking Oil 3L", category: "Oils", price: 2400 },
  { name: "Desi Ghee 1kg", category: "Oils", price: 2850 },
  { name: "Black Tea 950g", category: "Beverages", price: 1950 },
  { name: "Green Tea 100 bags", category: "Beverages", price: 650 },
  { name: "Sugar 5kg", category: "Essentials", price: 750 },
  { name: "Iodized Salt 800g", category: "Essentials", price: 65 },
  { name: "Red Chilli Powder 200g", category: "Spices", price: 310 },
  { name: "Turmeric Powder 200g", category: "Spices", price: 260 },
  { name: "Garam Masala 100g", category: "Spices", price: 340 },
];
// Sold once, in December: deleting that row loses the product, its price and its category.
const ONE_TIME_PRODUCT: Product = { name: "Saffron 1g", category: "Spices", price: 1200 };

interface Row {
  orderRef: string; orderDate: string; customer: Customer;
  product: string; category: string; unitPrice: string; quantity: string;
}

/** Catalog price on a date: cooking oil went up from 2,400 to 2,550 on 1 July. */
function priceOn(p: Product, month: number): number {
  return p.name === "Cooking Oil 3L" && month >= 7 ? 2550 : p.price;
}

/** The spreadsheet's mess, as it really happens when people type the same facts again and again. */
function customerAsTyped(c: Customer, month: number): Customer {
  // Ali Traders moved to Islamabad in August, but only some rows were updated (update anomaly).
  if (c.name === "Ali Traders" && month >= 8 && rand() < 0.5) return { ...c, city: "Islamabad" };
  // Madina Mart's email was typed in capitals on some rows.
  if (c.name === "Madina Mart" && rand() < 0.2) return { ...c, email: "Madina.Mart@gmail.com" };
  return c;
}
function categoryAsTyped(p: Product): string {
  // Black tea was filed as "Drinks" on some rows instead of "Beverages".
  return p.name === "Black Tea 950g" && rand() < 0.25 ? "Drinks" : p.category;
}

const rows: Row[] = [];
let orderNo = 1000;
const iso = (m: number, d: number) => `2026-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

for (let month = 1; month <= 12; month++) {
  const ordersThisMonth = between(10, 16);
  const days = Array.from({ length: ordersThisMonth }, () => between(1, 28)).sort((a, b) => a - b);
  for (const day of days) {
    const orderRef = `SO-${++orderNo}`;
    const base = pick(CUSTOMERS);
    const lines = between(1, 4);
    const products = [...PRODUCTS].sort(() => rand() - 0.5).slice(0, lines);
    // A few orders were typed with several products squeezed into one cell (breaks 1NF).
    if (lines >= 3 && rand() < 0.15) {
      const c = customerAsTyped(base, month);
      rows.push({
        orderRef, orderDate: iso(month, day), customer: c,
        product: products.map((p) => p.name).join(", "),
        category: [...new Set(products.map((p) => p.category))].join(", "),
        unitPrice: products.map((p) => priceOn(p, month)).join(", "),
        quantity: products.map(() => between(1, 20)).join(", "),
      });
      continue;
    }
    for (const p of products) {
      rows.push({
        orderRef, orderDate: iso(month, day), customer: customerAsTyped(base, month),
        product: p.name, category: categoryAsTyped(p), unitPrice: String(priceOn(p, month)), quantity: String(between(1, 20)),
      });
    }
  }
  if (month === 3) {
    rows.push({ orderRef: `SO-${++orderNo}`, orderDate: iso(3, 29), customer: ONE_TIME_CUSTOMER, product: "Sugar 5kg", category: "Essentials", unitPrice: "750", quantity: "40" });
  }
  if (month === 12) {
    rows.push({ orderRef: `SO-${++orderNo}`, orderDate: iso(12, 30), customer: CUSTOMERS[1], product: ONE_TIME_PRODUCT.name, category: ONE_TIME_PRODUCT.category, unitPrice: String(ONE_TIME_PRODUCT.price), quantity: "5" });
  }
}

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const values = rows
  .map((r, i) => `  (${i + 1}, ${q(r.orderRef)}, ${q(r.orderDate)}, ${q(r.customer.name)}, ${q(r.customer.email)}, ${q(r.customer.city)}, ${q(r.product)}, ${q(r.category)}, ${q(r.unitPrice)}, ${q(r.quantity)})`)
  .join(",\n");

const sql = `-- 0001: Stockroom's sales for 2026, exactly as the spreadsheet arrives.
-- Generated by scripts/generate-flat-sales.ts (seeded). Do not edit: add a new migration instead.
--
-- One row per order line, and every row repeats the customer's name, email and city and the
-- product's name, category and price. That repetition is the problem the next migrations fix:
--   * a few rows squeeze several products into one cell ("Basmati Rice 5kg, Sugar 5kg"),
--     so product_name, unit_price and quantity are text, not single values (breaks 1NF);
--   * Ali Traders moved to Islamabad in August, but only some rows were updated;
--   * Black Tea 950g is filed under two categories, and Madina Mart's email has two spellings.
-- Nothing here has a key or a constraint: a spreadsheet doesn't.
CREATE TABLE staging.flat_sales (
  row_no         int,   -- the spreadsheet's row number, kept only to point at rows
  order_ref      text,
  order_date     date,
  customer_name  text,
  customer_email text,
  customer_city  text,
  product_name   text,
  category       text,
  unit_price     text,
  quantity       text
);

INSERT INTO staging.flat_sales
  (row_no, order_ref, order_date, customer_name, customer_email, customer_city, product_name, category, unit_price, quantity)
VALUES
${values};
`;

writeFileSync("db/migrations/0001_staging_flat_sales.sql", sql);
console.log(`Wrote ${rows.length} rows (${orderNo - 1000} orders).`);
