**Live MCP URL:** `https://learn-mcp-step-02.hussainezzi03-5ba.workers.dev/mcp`

# Step 02 notes: Designing good tools

Stockroom's account notes for sales reps, as four tools stored in Workers KV: `list_notes`, `get_note`, `create_note` and `delete_note`.

## What changed from step 1

| File | What it does |
| --- | --- |
| `src/tools.ts` | The four tools. Each has a description in the user's words, a tight Zod input schema, an `outputSchema`, structured content plus a one-line text summary, and annotations. |
| `src/notes-store.ts` | A small repository over KV (`note:<id>` keys). Each note's summary is stored in KV metadata, so `list_notes` is one list call. |
| `src/index.ts` | Still builds a fresh `McpServer` for every request. It reads the `NOTES` binding from `cloudflare:workers` env, never from memory. |
| `wrangler.jsonc` | Worker `learn-mcp-step-02` with its own KV namespace `learn-mcp-step-02-notes`, bound as `NOTES`. |
| `src/bad-tool.example.ts` + `DESIGN-COMPARISON.md` | A deliberately bad `do_note` tool (never registered) and why the good tools beat it. |
| `test/notes.test.ts` | 10 tests: tool list and annotations; the create → list → get → delete cycle; not-found errors; five schema rejections that each name the field; 20 concurrent creates; and a 404 off `/mcp`. |

## Design decisions

- **Why KV and not memory.** Cloudflare runs many copies of the Worker and can stop any of them at any time. A note kept in memory would live in one copy only, so the next call, answered by another copy, wouldn't see it. KV is shared by every copy. It is eventually consistent (up to about a minute between regions), which is fine for notes.
- **Annotations.** The read tools are `readOnlyHint`, so hosts can run them without asking. `delete_note` is `destructiveHint` and `idempotentHint`, so Claude and ChatGPT can ask before running it. `create_note` writes data but destroys nothing.
- **Errors.** Errors are tool results with `isError: true`, never thrown exceptions. A missing note returns "No account note has ID … Call list_notes …". A schema failure names the field, for example `title: Too small`.
- **Untrusted content.** Note titles and bodies are written by users. They are returned as data in `structuredContent`, never mixed into instructions.
- **Notes are shared by everyone** who uses this server until sign-in arrives in step 4.

## Run, test, deploy

```bash
npm ci
npm run typecheck   # wrangler types && tsc
npm test            # 10 tests, using Vitest's in-memory KV
npm run dev         # http://localhost:8787/mcp
npm run deploy
```

KV namespace created with: `npx wrangler kv namespace create learn-mcp-step-02-notes`

## Tool-selection prompts (they name no tool)

1. "Remember that I called Ali at Karachi Foods and he wants a price list on Friday." → `create_note`
2. "What notes do I have about my customers?" → `list_notes`
3. "What exactly did I write about Karachi Foods?" → `list_notes`, then `get_note`
4. "Log a follow-up: Sana at Lahore Traders asked for a 10% discount quote." → `create_note`
5. "Delete the Karachi Foods note, it's done." → `list_notes`, then `delete_note`, with a confirmation prompt

Results in Claude: <!-- fill in after testing --> · Results in ChatGPT: <!-- fill in after testing -->

## Practice answers

Practice: 
1B
2A
3B
4D
5C
6D
7C
8A
9C
10D
12A
13B
14B
15C
11A

## Reflection

This was a mind opening experience. I learnt in this step , how to make a global fetch funtion in index.ts , which accepts the incomping request. But the distinct part now , was that , for each request  , i was making a disticnt mcp handler , so the data between multiple request doenst  mingle up. But in case of memory , i was using KV , because KV  is a shared memory , whose binding we take from env.notes and supply it to each mcp handler. KV persists for one minute , and that doesnt wipe out the information a requests needs one comming subsequently. 
What was hard to learn was the process of understanding how the distrubuted edge network works. Because it feels like diving in to the role of a cloud engineer, but nevertheless this is the future.
What i want to learn next it to how to add more tools , and how to add the generetive UI in the chatgpt and claude.
