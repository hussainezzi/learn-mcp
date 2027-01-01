// The sales chart widget, shown with get_sales_summary results (src/order-tools.ts).
// Data arrives in structuredContent: { groupBy, groups, totals }. Each group has a label column
// (month, product or customer) and revenue. Drawn with plain HTML bars, no chart library, so the
// page stays small; every bar also shows its number as text, so the chart never relies on bar length
// (or colour) alone.
import { createRoot } from "react-dom/client";
import { useWidget } from "../shared/use-widget";
import "../shared/widget.css";
import "./sales-chart.css";

interface Summary {
  groupBy: "month" | "product" | "customer";
  groups: Record<string, unknown>[];
  totals: { orders: number; revenue: number; average_order_value: number };
}

const rupees = (n: number) => `Rs ${n.toLocaleString("en-PK", { maximumFractionDigits: 0 })}`;
const monthName = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
const HEADINGS = { month: "Revenue by month", product: "Revenue by product", customer: "Revenue by customer" } as const;

/** The label for one group: its month, product or customer, as text. */
function labelOf(group: Record<string, unknown>, by: Summary["groupBy"]): string {
  const value = String(group[by] ?? "—");
  return by === "month" ? monthName(value) : value;
}

function SalesChart() {
  const { outcome, connectError } = useWidget<Summary>("Sales chart");
  if (connectError) return <p className="widget error">This widget couldn't connect to the chat.</p>;
  if (outcome.kind === "waiting") return <p className="widget muted">Loading sales…</p>;
  if (outcome.kind === "error") return <p className="widget error" role="alert">{outcome.message}</p>;

  const { groupBy, groups, totals } = outcome.data;
  if (totals.orders === 0 || groups.length === 0) return <p className="widget muted">No sales in that period.</p>;

  // Months read best oldest to newest; products and customers come biggest first from the server.
  const bars = groupBy === "month" ? [...groups].reverse() : groups;
  const biggest = Math.max(...bars.map((g) => Number(g.revenue) || 0), 1);

  return (
    <div className="widget">
      <h1 className="title">{HEADINGS[groupBy]}</h1>
      <div className="totals">
        <div><span className="muted">Revenue</span><strong>{rupees(totals.revenue)}</strong></div>
        <div><span className="muted">Orders</span><strong>{totals.orders.toLocaleString("en-PK")}</strong></div>
        <div><span className="muted">Average order</span><strong>{rupees(totals.average_order_value)}</strong></div>
      </div>
      <ul className="bars" aria-label={HEADINGS[groupBy]}>
        {bars.map((g, i) => {
          const revenue = Number(g.revenue) || 0;
          return (
            <li key={i} className="bar-row">
              <span className="label">{labelOf(g, groupBy)}</span>
              <span className="track" aria-hidden="true"><span className="fill" style={{ width: `${(revenue / biggest) * 100}%` }} /></span>
              <span className="value">{rupees(revenue)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<SalesChart />);
