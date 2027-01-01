# Step 11: Durable Objects — notes

**Live MCP URL:** https://learn-mcp-step-11.hussainezzi03-5ba.workers.dev/mcp

## What I built
- A `UserState` Durable Object: one small "memory box" per signed-in user, with SQLite storage.
- Four draft tools: `add_to_draft`, `view_draft`, `clear_draft`, `submit_draft`. A draft is built over several messages and saved to Neon only on submit (reusing the `create_order` logic). The draft is cleared only after the order is saved; if saving fails, the draft is kept.
- A rate limit: at most 20 write-tool calls per user per minute. It returns a clear, recoverable error that says how many seconds to wait. Read-only tools are never counted.
- An alarm that deletes a draft left untouched for 24 hours.
- The `/mcp` handler stays stateless (`createMcpHandler`); state lives only in the Durable Object, never in Worker memory. This is unlike the old `McpAgent` pattern, which created one Durable Object per MCP session.

## Durable Object namespace
`npx cf durable-objects namespaces list`:

```
name: learn-mcp-step-11_UserState
script: learn-mcp-step-11
class: UserState
use_sqlite: true
```

## Tests
| Test | Result |
| --- | --- |
| Typecheck (`npm run typecheck`) | Pass |
| Full suite (`npm test`) | 167 of 167 pass (20 files), including 12 new step 11 tests |
| 30 truly simultaneous `hitRateLimit` calls | Exactly 20 allowed |
| 21st `add_to_draft` in a minute | Rate-limit error; reads not counted; other users unaffected |
| Alarm on a stale draft / a fresh draft | Stale draft cleared; fresh draft kept and alarm re-set |
| Draft submit / failed submit | Order saved and draft cleared / draft kept |
| Deployed `/mcp` without sign-in | 401; `.well-known` returns 200 |
| Claude: 25 separate `add_to_draft` calls | Calls 1–20 succeeded, 21–25 got the rate-limit message (`claude.png`) |
| ChatGPT: 25 separate `add_to_draft` calls | 20 succeeded, 5 rate-limited (`chatgpt.png`) |

## Client differences
- Claude showed each failed call with the server's exact message ("try again in 46 seconds") and offered to wait for the limit to reset and retry.
- ChatGPT ran the 25 calls and summarised them as a table (20 succeeded, 5 rate-limited).

## Tenant isolation
Each object's name is built by the tenant helper from the **verified** company and user IDs in the sign-in token: `org:<orgId>:user:<userId>`. No tool takes a company or user ID as input, so nobody can open another person's box. A test proves the same user ID in two different companies gets two separate objects, and each user sees only their own draft.

## Reflection
- **What I learned:** A Durable Object is a private memory for one person, where they can save data temporarily, like a personal handy file that isn't submitted to the boss yet. Each person has their own Durable Object, and no one can see anyone else's.
- **What was hard and how I got past it:** I ran out of Hyperdrive connections (the free limit is 10), so I had to delete the old step 6 connection. That server can no longer reach its database, so it can't be tested any more.
- **What I will learn next on my own:** Queues, and how they work for doing big jobs in the background.
