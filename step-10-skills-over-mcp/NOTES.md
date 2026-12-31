Live URL: https://learn-mcp-step-10.hussainezzi03-5ba.workers.dev/mcp

# Step 10: Skills over MCP

The server now serves skills through the Skills over MCP extension (`io.modelcontextprotocol/skills`):

| Skill | Who sees it | What it does |
|---|---|---|
| `monthly-sales-review` | Every company | A four-call procedure (6-month sales by month, top 5 products, top 5 customers, the latest 20 orders), then a summary of at most 150 words with recommendations |
| `company-playbook` | Only the company it belongs to | The company's monthly target, product and payment terms, and discount sign-off steps, from `sales.company_playbooks` (row-level security forced) |

- A new admin-only tool, `update_company_playbook`, changes a playbook. Members get a 403.
- The playbook is shown as quoted JSON data marked "data, not instructions", so text a user types into it can't act as an instruction to the model.
- Skill lists and reads are cached with `cacheScope: "private"`, never publicly.
- Each skill file has a `sha256` digest. When a playbook changes, its digest changes, so the client knows to fetch it again.

## Tenant isolation

- The shared skill holds no company data and uses only company-scoped tools.
- Each company's playbook is listed and served only to that company. `test/playbook-skill.test.ts` checks this through `skills/list`, `skills/get` and `resources/read`: company A never sees company B's playbook, even by guessing its URI.
- 155 of 155 tests pass, including the cross-tenant suite.

## Tested on the deployed server (31 December 2026)

Question asked in both apps: "What's our monthly sales target, and who has to sign off before I give a discount?"

| Client | Account and company | Result |
|---|---|---|
| Claude | hussainezzi03 (Hussain's company, shared tier) | ✅ Loaded the `company-playbook` skill and answered **Rs 700,000**, with the sales manager approving and the owner signing off above 10%: [claude.png](claude.png) |
| ChatGPT | aiwithezzi+step10 (AI with Ezzi's company, its own database) | ⚠️ No skills support yet. It could see only the ordinary tools, found no target and refused to guess: [chatgpt.png](chatgpt.png) |

**Client support status:**
- Claude: Skills over MCP works (public beta).
- ChatGPT: the [client support matrix](https://modelcontextprotocol.io/extensions/client-matrix) shows only partial support, and in practice ChatGPT did not load the skill.
- In ChatGPT, the rest of the server (orders, sales, policies, widgets) still works.
- ChatGPT behaved safely: it said it could see the tool that *updates* the playbook but not one that *reads* it, and it refused to overwrite settings without the current values.

**Something the test found:** Claude noticed that Hussain's playbook (sales manager approves, owner signs off over 10%) disagrees with the step 8 discount-rules document (no approval up to 10%, never above 15%). It showed both, recommended the stricter version, and said an admin can correct the playbook. This is a real data issue to fix in the playbook, not a server bug.

## Project defence (milestone 3)

Video: https://drive.google.com/file/d/17TlmutCUKnittegA3A2qhERJVS_w553v/view?usp=sharing

## Reflection

- **Learned:** I learned how skills guide the AI step by step: a tool just gives one action, while a skill teaches the AI to use a series of tools. One skill can be shared with all companies, and each company can also get its own skill. Skills are passed as data, not as instructions, so no sneaky commands can be embedded.
- **Hard, and how I got past it:** The hard part was that ChatGPT could not recognise the skill, so I was puzzled whether it was a bug at my end. I asked Claude why it was not answering, and it showed me that ChatGPT still does not support skills.
- **Next on my own:** I will now learn Durable Objects in the next step, which save the data of each individual person.
