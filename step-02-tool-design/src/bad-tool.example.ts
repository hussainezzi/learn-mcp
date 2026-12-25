/**
 * A DELIBERATELY BAD tool, kept only for the comparison in DESIGN-COMPARISON.md.
 * It is never registered on the server. Do not copy it.
 */
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

export function registerBadTool(server: McpServer, kv: KVNamespace): void {
  server.registerTool(
    "do_note", // vague verb; one tool for every action
    {
      // no description and no annotations
      inputSchema: z.object({
        action: z.string(), // any string: "add", "Add", "create", "remove"...
        data: z.any(), // anything at all
      }),
    },
    async ({ action, data }) => {
      if (action === "add") {
        await kv.put(String(Date.now()), JSON.stringify(data));
        return { content: [{ type: "text", text: "ok" }] };
      }
      if (action === "del") {
        await kv.delete(String(data));
        return { content: [{ type: "text", text: "ok" }] }; // "ok" even if nothing was there
      }
      throw new Error("bad action"); // opaque failure the model can't recover from
    },
  );
}
