Live MCP URL: https://learn-mcp-step-07.hussainezzi03-5ba.workers.dev/mcp

# Step 7: multi-tenancy

## Results

Two people, in two companies, tested on the deployed server in Claude and ChatGPT:

| Who | Company | Where its data lives |
|---|---|---|
| hussainezzi03@gmail.com | hussain ezzi's company | shared database (row-level security) |
| aiwithezzi@gmail.com | AI with Ezzi's company | its own dedicated database (enterprise tier) |

- **Order created in one company** (SO-E231A691) – [01-order-created.png](01-order-created.png)
- **The other company can't find it by ID**: "couldn't find an exact match" – [claude.png](claude.png)
- **An admin changes settings**: currency changed in their own company – [03-admin-changes-currency.png](03-admin-changes-currency.png)
- **Invitation link** given to aiwithezzi@gmail.com – [04-invitation-link.png](04-invitation-link.png), accepted – [05-invitation-accepted.png](05-invitation-accepted.png)
- **A user in two companies picks each in turn** on the deployed server, with no loop – [06-company-picker.png](06-company-picker.png), [07-company-picker-again.png](07-company-picker-again.png)
- **A member is refused**: changing the currency gives "Permission denied … Member role, not Admin" – [chatgpt.png](chatgpt.png)
- Automated tests: 115 of 115 passed, including 16 of 16 cross-company attacks that failed as they must (see [TENANCY.md](TENANCY.md)).

## Reflection

- **Learned:** one server can serve many companies, and each one only sees its own orders and settings. The big customer even gets its own database.
- **Hard:** making the company choice page work after it was put online.
- **Next:** searching orders by meaning, in step 8.
