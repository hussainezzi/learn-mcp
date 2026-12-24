import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const PROTOCOL_VERSION = "2026-07-28";

/** The per-request envelope every 2026-07-28 request carries in place of a handshake. */
const ENVELOPE = {
  "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
  "io.modelcontextprotocol/clientInfo": { name: "step-01-test", version: "0.0.0" },
  "io.modelcontextprotocol/clientCapabilities": {},
};

/** Sends one JSON-RPC request to /mcp and returns the parsed JSON-RPC reply. */
async function rpc(method: string, params: Record<string, unknown>, id: number) {
  const response = await exports.default.fetch("https://example.com/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOL_VERSION,
      "mcp-method": method,
      ...(typeof params.name === "string" ? { "mcp-name": params.name } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params: { ...params, _meta: ENVELOPE } }),
  });
  const body = await response.text();
  // The reply may be plain JSON or a single Server-Sent Event.
  const json = body.startsWith("{") ? body : body.split("\n").find((l) => l.startsWith("data:"))!.slice(5);
  return { status: response.status, message: JSON.parse(json) };
}

describe("stateless MCP server", () => {
  it("lists greet and get_time", async () => {
    const { message } = await rpc("tools/list", {}, 1);
    const names = message.result.tools.map((t: { name: string }) => t.name).sort();
    expect(names).toEqual(["get_time", "greet"]);
  });

  it("keeps 20 concurrent greet calls separate", async () => {
    const names = Array.from({ length: 20 }, (_, i) => `User-${i}`);
    const replies = await Promise.all(
      names.map((name, i) => rpc("tools/call", { name: "greet", arguments: { name } }, i + 100)),
    );
    replies.forEach(({ status, message }, i) => {
      expect(status).toBe(200);
      expect(message.id).toBe(i + 100);
      expect(message.result.content[0].text).toContain(`Hello, ${names[i]}!`);
      // No other user's name leaks into this reply.
      for (const other of names) {
        if (other !== names[i]) expect(message.result.content[0].text).not.toContain(`${other}!`);
      }
    });
  });

  it("returns a tool error for an unknown timezone", async () => {
    const { message } = await rpc("tools/call", { name: "get_time", arguments: { timezone: "Mars/Base" } }, 2);
    expect(message.result.isError).toBe(true);
  });

  it("answers 404 off the /mcp route", async () => {
    const response = await exports.default.fetch("https://example.com/");
    expect(response.status).toBe(404);
  });
});
