# Bad tool vs good tools

`src/bad-tool.example.ts` holds `do_note`, a deliberately bad tool. It is never registered on the server. The real server offers four tools instead: `list_notes`, `get_note`, `create_note` and `delete_note`, in `src/tools.ts`.

| | Bad: `do_note` | Good: the four notes tools |
| --- | --- | --- |
| **Name** | A vague verb that hides four actions. A client that searches tools by the user's words ("save a note about Ali") may never match it. | One verb per tool, in the user's words: list, get, create, delete *note*. |
| **Description** | None. The model has to guess what `action` means. | Says what each tool does, when to use it, and which tool to call first ("call list_notes first"). |
| **Input schema** | `action: string`, `data: any`. "Add", "create" and "insert" all pass the schema and then fail at run time. | Required fields with limits: a 1–120 character title, a 1–2000 character body, up to 5 tags, a UUID `id`, a `limit` of 1–50. A bad call is refused at once, and the error names the field. |
| **Output** | `"ok"`, and nothing the model can use next. | A one-line summary plus `structuredContent` that matches an `outputSchema`, such as the new note's `id`. |
| **Annotations** | None, so the host can't tell a read from a delete. | Read tools are `readOnlyHint`. `delete_note` is `destructiveHint` and `idempotentHint`, so hosts can ask before deleting. |
| **Errors** | `throw new Error("bad action")`, an opaque failure. Deleting a missing note still says "ok". | `isError: true` with a next step: "No account note has ID … Call list_notes to see the IDs of existing notes, then try again." |

## Why the good version gets called correctly more often

The model never sees the code. It chooses and fills in a tool only from its name, description and schema.

- **One purpose per tool.** The model only has to pick a tool, not also invent an `action` value.
- **Descriptions are prompts.** They tell the model when to use each tool and what to do first.
- **Tight schemas move mistakes earlier.** The model gets a clear, fixable error at once, instead of a wrong write it can't detect.
- **Annotations let hosts protect users.** Claude and ChatGPT can run reads freely and ask before a delete.
- **Structured output makes calls chain.** `create_note` returns the `id` that `get_note` and `delete_note` need.
