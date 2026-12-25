import { env } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";
import { registerTools } from "./tools";

/**
 * Built for every request: a new McpServer with its tools, so no request
 * can ever see another request's state. The notes live in Workers KV
 * (env.NOTES), which every copy of the Worker shares, never in memory.
 */
function buildServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-02", version: "0.2.0" });
  registerTools(server, env.NOTES);
  return server;
}

// Created once when the Worker starts. It holds no request data.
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
