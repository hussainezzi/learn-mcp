// The order form widget, shown with open_order_form results (src/order-form-tool.ts).
// Data arrives in structuredContent: { customers, products } — this company's names only.
// HOW THE WIDGET CALLS A TOOL BACK THROUGH THE HOST:
//   app.callServerTool({ name: "create_order", arguments }) sends a tools/call to the host (Claude,
//   ChatGPT), which forwards it to this server over the user's own signed-in connection. So the server
//   applies every create_order check (company, validation, prices) exactly as for the model.
//   Then app.updateModelContext tells the model what was saved, without posting a chat message.
// Save locks the form after success, so a second click can't create the same order twice.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { outcomeOf, useWidget } from "../shared/use-widget";
import "../shared/widget.css";
import "./order-form.css";

interface Choices { customers: { name: string; city: string }[]; products: { name: string; list_price: number }[] }
interface SavedOrder { order_ref: string; order_date: string; customer: string; total: number; lines: { product: string; quantity: number }[] }
interface Line { product: string; quantity: number }

const rupees = (n: number) => `Rs ${n.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
const MAX_LINES = 50; // the same limit create_order enforces

function OrderForm() {
  const { app, outcome, connectError } = useWidget<Choices>("Order form");
  const [customer, setCustomer] = useState("");
  const [lines, setLines] = useState<Line[]>([{ product: "", quantity: 1 }]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<SavedOrder | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (connectError) return <p className="widget error">This widget couldn't connect to the chat.</p>;
  if (outcome.kind === "waiting") return <p className="widget muted">Opening the order form…</p>;
  if (outcome.kind === "error") return <p className="widget error" role="alert">{outcome.message}</p>;
  const { customers, products } = outcome.data;
  if (customers.length === 0 || products.length === 0) return <p className="widget muted">Add customers and products first: there's nothing to order yet.</p>;

  if (saved) {
    return (
      <div className="widget" role="status">
        <h1 className="title">Order {saved.order_ref} saved</h1>
        <p className="muted">{saved.customer} · {saved.lines.length} line{saved.lines.length === 1 ? "" : "s"} · {rupees(saved.total)} · {saved.order_date}</p>
      </div>
    );
  }

  const price = (name: string) => products.find((p) => p.name === name)?.list_price ?? 0;
  const filled = lines.filter((l) => l.product && l.quantity > 0);
  const estimate = filled.reduce((sum, l) => sum + price(l.product) * l.quantity, 0);
  const chosen = new Set(lines.map((l) => l.product));
  const canSave = !!app && !saving && customer !== "" && filled.length > 0 && filled.length === lines.length;

  // Immutable updates: each change builds a new array instead of editing the old one.
  const setLine = (i: number, change: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...change } : l)));
  const removeLine = (i: number) => setLines((ls) => ls.filter((_, j) => j !== i));

  async function save() {
    if (!app) return;
    setSaving(true);
    setProblem(null);
    try {
      const result = await app.callServerTool({ name: "create_order", arguments: { customer, items: filled } });
      const outcome = outcomeOf<SavedOrder>(result);
      if (outcome.kind !== "data") {
        setProblem(outcome.kind === "error" ? outcome.message : "The order wasn't saved.");
        return;
      }
      setSaved(outcome.data);
      // Let the model know, quietly, so a follow-up like "what did I just order?" works.
      await app.updateModelContext({
        content: [{ type: "text", text: `The user saved order ${outcome.data.order_ref} for ${outcome.data.customer} (${rupees(outcome.data.total)}) using the order form.` }],
      }).catch(() => {}); // a host that doesn't support it still has the saved order on screen
    } catch {
      setProblem("Couldn't reach the server. Nothing was saved; try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="widget" onSubmit={(e) => { e.preventDefault(); if (canSave) void save(); }}>
      <h1 className="title">New order</h1>

      <label className="field">
        <span>Customer</span>
        <select value={customer} onChange={(e) => setCustomer(e.target.value)} required>
          <option value="">Choose a customer…</option>
          {customers.map((c) => <option key={c.name} value={c.name}>{c.name} ({c.city})</option>)}
        </select>
      </label>

      <fieldset className="lines">
        <legend>Products</legend>
        {lines.map((line, i) => (
          <div className="line" key={i}>
            <select aria-label={`Product ${i + 1}`} value={line.product} onChange={(e) => setLine(i, { product: e.target.value })}>
              <option value="">Choose a product…</option>
              {products.map((p) => (
                <option key={p.name} value={p.name} disabled={p.name !== line.product && chosen.has(p.name)}>
                  {p.name} — {rupees(p.list_price)}
                </option>
              ))}
            </select>
            <input aria-label={`Quantity of product ${i + 1}`} type="number" min={1} max={10000} value={line.quantity}
              onChange={(e) => setLine(i, { quantity: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
            <button type="button" aria-label={`Remove product ${i + 1}`} onClick={() => removeLine(i)} disabled={lines.length === 1}>✕</button>
          </div>
        ))}
        <button type="button" onClick={() => setLines((ls) => [...ls, { product: "", quantity: 1 }])} disabled={lines.length >= Math.min(MAX_LINES, products.length)}>
          + Add a product
        </button>
      </fieldset>

      <p className="estimate">Estimated total <strong>{rupees(estimate)}</strong> <span className="muted">(at today's list prices)</span></p>
      {problem && <p className="error" role="alert">{problem}</p>}
      <button type="submit" className="primary" disabled={!canSave}>{saving ? "Saving…" : "Save order"}</button>
    </form>
  );
}

createRoot(document.getElementById("root")!).render(<OrderForm />);
