// Placeholder for the orders table (instruction 4 builds the real one). It proves the build works:
// React, the ext-apps runtime and this code all end up inlined in one HTML file the server can serve.
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import { useState } from "react";
import { createRoot } from "react-dom/client";

function OrdersTable() {
  const [summary, setSummary] = useState("Waiting for orders…");
  useApp({
    appInfo: { name: "Orders table", version: "0.9.0" },
    capabilities: {},
    onAppCreated: (app) => {
      // The tool's text answer, shown as text (React escapes it, so no page code in it can run).
      app.ontoolresult = (result) => {
        const first = result.content?.find((c) => c.type === "text");
        setSummary(first && "text" in first ? first.text : "No orders.");
      };
    },
  });
  return <p>{summary}</p>;
}

createRoot(document.getElementById("root")!).render(<OrdersTable />);
