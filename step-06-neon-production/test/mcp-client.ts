import { exports } from "cloudflare:workers";
import { signUp } from "./oauth";

const PROTOCOL_VERSION = "2026-07-28";

/** The per-request envelope every 2026-07-28 request carries in place of a handshake. */
const ENVELOPE = {
  "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
  "io.modelcontextprotocol/clientInfo": { name: "step-06-test", version: "0.0.0" },
  "io.modelcontextprotocol/clientCapabilities": {},
};

let nextId = 1;
let defaultToken: Promise<string> | undefined;

/** The token for a default signed-in user, created once per test file. */
function tokenForDefaultUser(): Promise<string> {
  defaultToken ??= signUp("Default").then((u) => u.token);
  return defaultToken;
}

/**
 * Sends one JSON-RPC request to /mcp and returns the parsed reply. It signs in as a default user
 * unless a token is given; pass `null` to send no token at all.
 */
export async function rpc(method: string, params: Record<string, unknown> = {}, token?: string | null) {
  const id = nextId++;
  const bearer = token === undefined ? await tokenForDefaultUser() : token;
  const response = await exports.default.fetch("https://example.com/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOL_VERSION,
      "mcp-method": method,
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      ...(mcpName(params) ? { "mcp-name": mcpName(params)! } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params: { ...params, _meta: ENVELOPE } }),
  });
  const body = await response.text();
  if (!body.startsWith("{") && !body.includes("data:")) return { status: response.status, headers: response.headers, message: null };
  const json = body.startsWith("{") ? body : body.split("\n").find((l) => l.startsWith("data:"))!.slice(5);
  return { status: response.status, headers: response.headers, message: JSON.parse(json) };
}

/** Calls a tool and returns its result. */
export async function callTool(name: string, args: Record<string, unknown>, token?: string) {
  const { message } = await rpc("tools/call", { name, arguments: args }, token);
  return message.result ?? { rpcError: message.error };
}

/** tools/call and prompts/get name their target by `name`, resources/read by `uri`. */
function mcpName(params: Record<string, unknown>): string | undefined {
  if (typeof params.name === "string") return params.name;
  if (typeof params.uri === "string") return params.uri;
  return undefined;
}
