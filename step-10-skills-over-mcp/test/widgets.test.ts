// The MCP Apps widget pages (src/widgets.ts): listed as ui:// resources, served with the MCP Apps
// MIME type, and fully self-contained, because the chat's sandbox blocks scripts from anywhere else.
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { describe, expect, it } from "vitest";
import { WIDGETS } from "../src/widgets";
import { callTool, rpc } from "./mcp-client";

describe("widget resources", () => {
  it("lists every widget as a ui:// resource", async () => {
    const { message } = await rpc("resources/list");
    const uris = (message.result.resources as { uri: string }[]).map((r) => r.uri);
    for (const widget of Object.values(WIDGETS)) expect(uris).toContain(widget.uri);
  });

  it.each(Object.values(WIDGETS))("serves $name as one self-contained MCP App page", async (widget) => {
    const { message } = await rpc("resources/read", { uri: widget.uri });
    const [page] = message.result.contents as { uri: string; mimeType: string; text: string }[];
    expect(page.uri).toBe(widget.uri);
    expect(page.mimeType).toBe(RESOURCE_MIME_TYPE); // text/html;profile=mcp-app: render it, don't print it
    expect(page.text).toMatch(/^<!doctype html>/i);
    // Nothing loaded from elsewhere: no <script src> and no stylesheet <link>, everything is inlined.
    expect(page.text).not.toMatch(/<script[^>]+\bsrc=/i);
    expect(page.text).not.toMatch(/<link[^>]+rel=["']?stylesheet/i);
  });
});

describe("tools linked to widgets", () => {
  // Which widget each tool shows. The host reads _meta.ui.resourceUri from tools/list.
  const LINKS: Record<string, string> = {
    list_orders: WIDGETS.ordersTable.uri,
    get_sales_summary: WIDGETS.salesChart.uri,
    open_order_form: WIDGETS.orderForm.uri,
  };

  it.each(Object.entries(LINKS))("%s names its widget in _meta.ui.resourceUri", async (tool, uri) => {
    const { message } = await rpc("tools/list");
    const found = (message.result.tools as { name: string; _meta?: { ui?: { resourceUri?: string } } }[]).find((t) => t.name === tool);
    expect(found?._meta?.ui?.resourceUri).toBe(uri);
  });
});

describe("open_order_form", () => {
  it("fills the form with the company's own customers and products, and reads only", async () => {
    const { message } = await rpc("tools/list");
    const tool = (message.result.tools as { name: string; annotations?: { readOnlyHint?: boolean } }[]).find((t) => t.name === "open_order_form");
    expect(tool?.annotations?.readOnlyHint).toBe(true); // saving happens in create_order, never here
    const r = await callTool("open_order_form", {});
    expect(r.isError).toBeFalsy();
    expect(Array.isArray(r.structuredContent.customers)).toBe(true);
    expect(Array.isArray(r.structuredContent.products)).toBe(true);
  });
});
