import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

/** Registers the step 1 tools on a freshly built server. */
export function registerTools(server: McpServer): void {
  server.registerTool(
    "greet",
    {
      title: "Greet a person",
      description:
        "Say hello to a person by name. Use this when the user asks to greet or welcome someone. Not for questions about the time.",
      inputSchema: z.object({
        name: z.string().trim().min(1).max(100).describe("The name of the person to greet, e.g. \"Ayesha\""),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ name }) => ({
      content: [{ type: "text", text: `Hello, ${name}! Welcome to Stockroom's MCP server.` }],
    }),
  );

  server.registerTool(
    "get_time",
    {
      title: "Get the current time",
      description:
        "Get the current date and time, optionally in a specific IANA timezone. Use this when the user asks what time or date it is, anywhere.",
      inputSchema: z.object({
        timezone: z
          .string()
          .optional()
          .describe("IANA timezone name, e.g. \"Asia/Karachi\" or \"Europe/London\". Defaults to UTC."),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ timezone }) => {
      const zone = timezone ?? "UTC";
      try {
        const formatted = new Intl.DateTimeFormat("en-GB", {
          timeZone: zone,
          dateStyle: "full",
          timeStyle: "long",
        }).format(new Date());
        return { content: [{ type: "text", text: `It is ${formatted} (${zone}).` }] };
      } catch {
        return {
          isError: true,
          content: [{ type: "text", text: `Unknown timezone "${zone}". Use an IANA name such as "Asia/Karachi".` }],
        };
      }
    },
  );
}
