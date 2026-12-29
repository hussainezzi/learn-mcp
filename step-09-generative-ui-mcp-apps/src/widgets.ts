// MCP Apps widgets (book chapter 20): each widget is a ui:// resource holding one self-contained HTML
// page, built by npm run build:widgets into widgets/dist/<name>/index.html and inlined into the Worker
// here at build time (a Worker has no file system to read it from at run time).
// A tool shows a widget by naming its URI in _meta.ui.resourceUri; the host (Claude, ChatGPT) then
// reads the resource, renders it in a sandboxed frame and passes it the tool's result.
// Only the standard @modelcontextprotocol/ext-apps APIs are used, so the same widget works in every host.
import { RESOURCE_MIME_TYPE, registerAppResource } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import ordersTableHtml from "../widgets/dist/orders-table/index.html?raw";

/** One widget: its ui:// address, a short name for the host's resource list, and its page. */
export interface Widget { uri: string; name: string; description: string; html: string }

export const WIDGETS = {
  ordersTable: {
    uri: "ui://stockroom/orders-table.html",
    name: "Orders table",
    description: "A table of the company's orders, one page at a time.",
    html: ordersTableHtml,
  },
} as const satisfies Record<string, Widget>;

/** Registers every widget page as a resource. The pages hold no company data: the data arrives in each tool result. */
export function registerWidgets(server: McpServer): void {
  for (const widget of Object.values(WIDGETS)) {
    registerAppResource(server, widget.name, widget.uri, { description: widget.description }, async () => ({
      contents: [{ uri: widget.uri, mimeType: RESOURCE_MIME_TYPE, text: widget.html }],
    }));
  }
}
