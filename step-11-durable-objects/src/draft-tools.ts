// add_to_draft, view_draft, clear_draft, submit_draft: build an order over several messages.
// The draft lives in the user's own UserState Durable Object; only submit_draft writes to Neon.
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { TenantContext } from "./tenant";
import { createOrder } from "./create-order-tool";
import { type DbRunner, isoDate, READ_ONLY } from "./sales-tools";
import { fail, ok } from "./tools";
import { MAX_QUANTITY, type Draft } from "./user-state";
import type { UserStateApi } from "./user-state-client";

const name = z.string().trim().min(1).max(200);

/** The draft as tools return it (structured content). */
function draftView(draft: Draft | null) {
  return {
    customer: draft?.customer ?? null,
    items: draft?.items ?? [],
    lastChanged: draft ? new Date(draft.updatedAt).toISOString() : null,
  };
}

const draftOutput = z.object({
  customer: z.string().nullable(),
  items: z.array(z.object({ product: z.string(), quantity: z.number() })),
  lastChanged: z.string().nullable(),
});

/** One line describing the draft, for the text summary. */
const describe = (d: Draft) =>
  `Draft for ${d.customer ?? "(no customer yet)"}: ${d.items.map((i) => `${i.quantity} × ${i.product}`).join(", ")}.`;

/**
 * Registers the draft tools.
 * @param state the signed-in user's UserState object (named from the verified company and user)
 */
export function registerDraftTools(server: McpServer, ctx: TenantContext, runDb: DbRunner, state: () => UserStateApi): void {
  server.registerTool(
    "add_to_draft",
    {
      title: "Add to the draft order",
      description:
        "Add a product to the user's draft order, kept between messages until submitted. Adding a product that is already there adds to its quantity. " +
        "Set customer when the user names one (it replaces the earlier customer). Names are checked when the draft is submitted. " +
        "Use this when the user builds an order step by step; use create_order only when they give the whole order at once.",
      inputSchema: z.object({
        product: name.describe("The product's name"),
        quantity: z.number().int().min(1).max(MAX_QUANTITY).describe(`Units to add (1-${MAX_QUANTITY})`),
        customer: name.optional().describe("The customer's name, if the user gave it"),
      }),
      outputSchema: draftOutput,
      // Changes the draft (not read-only); never removes anything (not destructive); repeating it
      // adds the quantity again (not idempotent). It touches only our own storage.
      annotations: { title: "Add to the draft order", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ product, quantity, customer }) => {
      const result = await state().addToDraft({ product, quantity }, customer);
      if ("error" in result) return fail(result.error);
      return ok(describe(result.draft), draftView(result.draft));
    },
  );

  server.registerTool(
    "view_draft",
    {
      title: "View the draft order",
      description: "Show the user's current draft order (customer and products). Nothing is saved as an order until submit_draft.",
      inputSchema: z.object({}),
      outputSchema: draftOutput,
      annotations: { title: "View the draft order", ...READ_ONLY },
    },
    async () => {
      const draft = await state().getDraft();
      return ok(draft ? describe(draft) : "There is no draft order. Start one with add_to_draft.", draftView(draft));
    },
  );

  server.registerTool(
    "clear_draft",
    {
      title: "Clear the draft order",
      description: "Throw away the user's draft order. Confirm with the user first; saved orders are not affected.",
      inputSchema: z.object({}),
      outputSchema: z.object({ cleared: z.boolean() }),
      // Deletes the draft (destructive); clearing twice leaves the same result (idempotent).
      annotations: { title: "Clear the draft order", readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const cleared = await state().clearDraft();
      return ok(cleared ? "The draft order was cleared." : "There was no draft order to clear.", { cleared });
    },
  );

  server.registerTool(
    "submit_draft",
    {
      title: "Submit the draft order",
      description:
        "Save the user's draft as a real order in the company's database, with the same checks as create_order, then clear the draft. " +
        "Show the user the draft (view_draft) and get their confirmation first. If saving fails, the draft is kept so they can fix it.",
      inputSchema: z.object({
        orderDate: isoDate.optional().describe("The order date (YYYY-MM-DD); today if left out. Not in the future."),
      }),
      outputSchema: z.object({
        order_ref: z.string(),
        order_date: z.string(),
        customer: z.string(),
        lines: z.array(z.object({ product: z.string(), quantity: z.number(), unit_price: z.number(), line_total: z.number() })),
        total: z.number(),
      }),
      // Adds an order (not read-only, not destructive); submitting twice can't make two orders,
      // because the draft is cleared after the first succeeds, but it isn't strictly idempotent.
      annotations: { title: "Submit the draft order", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ orderDate }) => {
      const draft = await state().getDraft();
      if (!draft || draft.items.length === 0) return fail("There is no draft order to submit. Add products with add_to_draft first.");
      if (!draft.customer) return fail("The draft has no customer yet. Ask the user which customer, then call add_to_draft with customer set.");

      const result = await createOrder(runDb, ctx.orgId, { customer: draft.customer, orderDate, items: draft.items });
      if ("error" in result) return fail(`${result.error} The draft was kept, so it can be fixed and submitted again.`);

      // Cleared only AFTER the order is saved: a failed save never loses the user's draft.
      await state().clearDraft();
      const o = result.order;
      return ok(`Submitted: order ${o.order_ref} for ${o.customer}, ${o.lines.length} line(s), Rs ${o.total}. The draft is now empty.`, o);
    },
  );
}
