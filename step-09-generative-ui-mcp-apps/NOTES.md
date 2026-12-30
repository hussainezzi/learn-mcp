Live URL: https://learn-mcp-step-09.hussainezzi03-5ba.workers.dev/mcp

# Step 9: MCP Apps widgets

Three widgets, built with React and only the standard `@modelcontextprotocol/ext-apps` APIs, served as `ui://` resources:

| Widget | Shown with | What it does |
|---|---|---|
| Orders table (`ui://stockroom/orders-table.html`) | `list_orders` | A table of orders, with a **Next page** button that calls `list_orders` again through the host |
| Sales chart (`ui://stockroom/sales-chart.html`) | `get_sales_summary` | Revenue bars by month, product or customer, with totals; every bar also shows its amount as text |
| Order form (`ui://stockroom/order-form.html`) | `open_order_form` (new, read-only) | Pick a customer and products from the company's own lists; **Save** calls `create_order` through the host (`app.callServerTool`), so every server check still applies |

- Each widget is built by `npm run build:widgets` into one self-contained HTML page (React and everything inlined, about 440 KB), because the chat sandbox blocks scripts from anywhere else. It runs before deploy, dev, typecheck and test.
- Every tool still returns its text answer, so a host without MCP Apps gets a useful reply.
- Colours and fonts come from the host (`useHostStyles`), with light and dark fallbacks.
- Customer and product names are shown as text, never as HTML.
- A page of orders is at most 50 rows (about 12 KB), far under the hosts' roughly 150,000-character cap.

## Tested on the deployed server (30 and 31 December 2026)

Claude as hussainezzi03@gmail.com (Hussain's company, shared tier); ChatGPT as aiwithezzi@gmail.com (AI with Ezzi's company, its own database). The step 8 accounts and companies were copied into step 9's sign-in database, so the data copied with the Neon branch kept the same company IDs.

| Test | Claude | ChatGPT |
|---|---|---|
| Orders table renders | ✅ [01](01-claude-orders-table.png) | ✅ [09](09-chatgpt-orders-table.png) |
| Next page (widget calls the tool back) | ✅ older orders loaded: [02](02-claude-next-page.png) | ✅ "Page 3": [10](10-chatgpt-next-page.png), [11](11-chatgpt-dark-mode.png) |
| Sales chart renders | ✅ [03](03-claude-sales-chart.png) | ✅ [06](06-chatgpt-sales-chart.png) |
| Order form | ✅ opened and saved "Order SO-3C91F95D saved": [04](04-claude-order-saved.png) | ✅ opened with the company's lists: [07](07-chatgpt-order-form.png); saving not yet tested here |
| Dark mode | ✅ chart follows the dark theme: [12](12-claude-dark-mode.png) | ✅ table follows the dark theme: [11](11-chatgpt-dark-mode.png) |
| Error state (dates backwards) | ✅ tool's error shown as a clear message: [05](05-claude-error.png) | ✅ clear message: [08](08-chatgpt-error.png) |

**Differences between clients:**
- Claude labels each widget with the tool name and a "Custom" badge; ChatGPT shows "Opened <tool title>".
- For the backwards date range, Claude called `list_orders` and showed the server's error; ChatGPT spotted the problem and answered without calling the server.
- In Claude, the model's own reply under the order form was written when the form opened ("nothing is recorded until you save"), so it reads oddly after saving. The widget tells the model about the saved order quietly (`updateModelContext`), not with a new message.
- Both picked the intended widget for each request with the tool descriptions from instruction 6.

## Reflection

- **Learned:** answers can now appear as real screens inside Claude and ChatGPT: a table, a chart and a form. One widget works in both because it uses only the standard MCP Apps tools.
- **Hard:** making each widget one self-contained page, because the chat blocks loading anything from outside.
- **Next:** teaching the server reusable skills, in step 10.
