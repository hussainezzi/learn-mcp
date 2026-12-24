**Live MCP URL:** `https://learn-mcp-step-01.hussainezzi03-5ba.workers.dev/mcp`

# Step 01 notes: Hello World MCP server

A minimal remote MCP server on Cloudflare Workers with two tools, `greet` and `get_time`, served statelessly at `/mcp` with `createMcpHandler` (from `agents/mcp/server`) and MCP SDK v2 (`@modelcontextprotocol/server`).

## Files

| File | What it does |
| --- | --- |
| `src/index.ts` | Builds the MCP handler once at module level; its factory builds a fresh `McpServer` for every request. Anything other than `/mcp` gets 404. |
| `src/tools.ts` | Registers `greet` (required `name`) and `get_time` (optional IANA `timezone`, bad zones return a tool error). |
| `wrangler.jsonc` | Worker `learn-mcp-step-01`, `compatibility_date` 2026-12-24 (UTC), no `nodejs_compat`. |
| `tsconfig.json` | TypeScript 7, type-check only (`noEmit`), `bundler` resolution, `isolatedModules`. |
| `test/stateless.test.ts` | Vitest + `@cloudflare/vitest-plugin`: lists tools, sends 20 concurrent `greet` calls and checks each reply has its own name, checks the bad-timezone error and the 404. |
| `.dev.vars.example` | Placeholder only. This step has no secrets. |

## Run, test, deploy

```bash
npm ci
npm run typecheck   # wrangler types && tsc
npm test            # vitest run
npm run dev         # http://localhost:8787/mcp
npx @modelcontextprotocol/inspector   # connect to http://localhost:8787/mcp (Streamable HTTP)
npx wrangler login
npm run deploy
```

## What I learned while building it

- The 2026-07-28 spec has no `initialize` handshake. Every request must carry a `_meta` envelope (`io.modelcontextprotocol/protocolVersion`, `clientInfo`, `clientCapabilities`), and the HTTP headers must agree with the body: `MCP-Protocol-Version`, `Mcp-Method`, and `Mcp-Name` for `tools/call`. The SDK rejects a request with 400 if any of them is missing.
- If the `McpServer` were created once at module level, every request handled by the same isolate would share one server object and its request state, so concurrent users could see each other's data. The factory gives each request its own server.

## Practice answers

Practice: <!-- write your 15 answers here before opening the key -->
Asked the claude to explain the answers.

## Reflection

<!-- Three lines in your own words: what worked, what surprised you, what you would do differently. -->
The Mcp architecture surpirsed me really. unitl now i was making a vps my server ,and letting everyone use that server after authentication. But this is amazing , as for each request , a new tiny server computer , called server object is going to be inititalize , which will safeguard my clients from leaking thier data accidently to anyone else. My claude gave 20 concurrent requests to test that , and all tests were passed. Amazing. what could i have done differntly was to know beforehand , what a worker is, how edge computing work. Because at start i couldnt comprehend how these terminlogies works. Hence i couldng grasp ,what is a intital handshake , and how this architecture removes it by giving a _meta envelope at start of each request.
