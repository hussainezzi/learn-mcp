// The orders table widget, shown with list_orders results (src/order-tools.ts).
// - Data arrives in the tool's structuredContent: { orders, nextCursor, pageRevenue }.
// - "Next page" calls list_orders again THROUGH THE HOST (app.callServerTool) with the same filters
//   and the cursor, so the server still checks the company and role; the model isn't involved.
// - Every value is shown as text: React escapes it, so a customer name holding page code stays text.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { outcomeOf, useWidget } from "../shared/use-widget";
import "../shared/widget.css";
import "./orders-table.css";

interface Order { order_id: string; order_ref: string; order_date: string; customer: string; lines: number; total: number }
interface OrdersPage { orders: Order[]; nextCursor: string | null; pageRevenue: number }

const rupees = (n: number) => `Rs ${n.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function OrdersTable() {
  const { app, input, outcome, setOutcome, connectError } = useWidget<OrdersPage>("Orders table");
  const [pageNumber, setPageNumber] = useState(1);
  const [loading, setLoading] = useState(false);

  async function nextPage(cursor: string) {
    if (!app) return;
    setLoading(true);
    try {
      // The same filters the model chose (input), plus the cursor for the next page.
      const result = await app.callServerTool({ name: "list_orders", arguments: { ...input, cursor } });
      setOutcome(outcomeOf<OrdersPage>(result));
      setPageNumber((n) => n + 1);
    } catch {
      setOutcome({ kind: "error", message: "Couldn't load the next page. Ask again in the chat." });
    } finally {
      setLoading(false);
    }
  }

  if (connectError) return <p className="widget error">This widget couldn't connect to the chat.</p>;
  if (outcome.kind === "waiting") return <p className="widget muted">Loading orders…</p>;
  if (outcome.kind === "error") return <p className="widget error" role="alert">{outcome.message}</p>;

  const { orders, nextCursor, pageRevenue } = outcome.data;
  if (orders.length === 0) return <p className="widget muted">No orders match. Try a wider date range.</p>;

  return (
    <div className="widget">
      <h1 className="title">Orders</h1>
      <p className="muted summary">
        Page {pageNumber} · {orders.length} order{orders.length === 1 ? "" : "s"} · {rupees(pageRevenue)} on this page
      </p>
      <div className="scroll">
        <table>
          <thead>
            <tr><th scope="col">Order</th><th scope="col">Date</th><th scope="col">Customer</th><th scope="col" className="num">Lines</th><th scope="col" className="num">Total</th></tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.order_id}>
                <td className="ref">{o.order_ref}</td>
                <td>{day(o.order_date)}</td>
                <td>{o.customer}</td>
                <td className="num">{o.lines}</td>
                <td className="num">{rupees(o.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="footer">
        {nextCursor
          ? <button type="button" onClick={() => nextPage(nextCursor)} disabled={loading || !app}>{loading ? "Loading…" : "Next page"}</button>
          : <span className="muted">That's every matching order.</span>}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<OrdersTable />);
