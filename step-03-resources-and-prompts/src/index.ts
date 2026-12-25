import { env } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";
import { registerPrompts } from "./prompts";
import { registerResources } from "./resources";
import { registerTools } from "./tools";

/**
 * Built for every request: a new McpServer with its tools, resources and prompt, so no request
 * can ever see another request's state. The notes live in Workers KV (env.NOTES), which every
 * copy of the Worker shares, never in memory.
 */
function buildServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-03", version: "0.3.0" });
  // Tell clients with an open subscriptions/listen stream that the note resources changed.
  registerTools(server, env.NOTES, () => mcpHandler.notify.resourcesChanged());
  registerResources(server, env.NOTES);
  registerPrompts(server);
  return server;
}

// Created once when the Worker starts. It holds no request data, only the open listen streams.
const mcpHandler = createMcpHandler(buildServer, { route: "/mcp" });

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/mcp") {
      return mcpHandler(request, env, ctx);
    }
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
