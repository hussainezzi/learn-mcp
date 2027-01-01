// UserState: one Durable Object per signed-in user (named org:<orgId>:user:<userId>), holding small
// state that must be exact and survive between tool calls: a draft order and a rate-limit counter.
// The /mcp handler stays stateless; it only asks this object to read or change its state.
import { DurableObject } from "cloudflare:workers";

/** One product line in a draft. */
export interface DraftLine {
  product: string;
  quantity: number;
}

/** A draft order a user builds over several messages, before it is saved to Neon. */
export interface Draft {
  customer: string | null;
  items: DraftLine[];
  updatedAt: number; // ms since 1970; the alarm clears the draft 24 hours after this
}

/** The answer to "may this user make another write call now?". */
export interface RateDecision {
  allowed: boolean;
  remaining: number; // calls left in the current minute (after this one, if allowed)
  retryAfterSeconds: number; // 0 when allowed; otherwise when the oldest call leaves the window
}

export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000; // a draft untouched for a day is cleared
export const MAX_DRAFT_LINES = 50; // the same limit as create_order
export const MAX_QUANTITY = 10_000;

const DRAFT_KEY = "draft";
const CALLS_KEY = "writeCalls"; // timestamps of recent write calls, oldest first

/**
 * Each method runs inside this one object, and the runtime's input gate stops another request from
 * running between a storage read and the write after it. So two simultaneous calls can never both
 * read the same count, which is what makes the rate limit exact.
 */
export class UserState extends DurableObject<Env> {
  /** The current draft, or null when there is none. */
  async getDraft(): Promise<Draft | null> {
    return (await this.ctx.storage.get<Draft>(DRAFT_KEY)) ?? null;
  }

  /**
   * Adds a product (or adds to its quantity if it is already there) and optionally sets the customer.
   * Returns the new draft, or an error message the user can act on.
   */
  async addToDraft(line: DraftLine, customer?: string): Promise<{ draft: Draft } | { error: string }> {
    const current = (await this.getDraft()) ?? { customer: null, items: [], updatedAt: 0 };
    const key = line.product.toLowerCase();
    const existing = current.items.find((i) => i.product.toLowerCase() === key);
    const newQuantity = (existing?.quantity ?? 0) + line.quantity;
    if (newQuantity > MAX_QUANTITY) return { error: `That would make ${newQuantity} units of "${line.product}"; the most for one product is ${MAX_QUANTITY}.` };
    if (!existing && current.items.length >= MAX_DRAFT_LINES) return { error: `A draft can hold at most ${MAX_DRAFT_LINES} products. Submit or clear it first.` };

    // A new draft object each time (no in-place changes), then one write.
    const items = existing
      ? current.items.map((i) => (i === existing ? { ...i, quantity: newQuantity } : i))
      : [...current.items, { product: line.product, quantity: line.quantity }];
    const draft: Draft = { customer: customer ?? current.customer, items, updatedAt: Date.now() };
    await this.saveDraft(draft);
    return { draft };
  }

  /** Removes the draft. Returns whether there was one. */
  async clearDraft(): Promise<boolean> {
    return this.ctx.storage.delete(DRAFT_KEY);
  }

  /**
   * Records one write call if the user is under the limit. A sliding window: the calls of the last
   * `windowMs` are kept, so the limit is exact at any moment, not only at minute boundaries.
   */
  async hitRateLimit(limit: number, windowMs: number): Promise<RateDecision> {
    const now = Date.now();
    const recent = ((await this.ctx.storage.get<number[]>(CALLS_KEY)) ?? []).filter((t) => t > now - windowMs);
    if (recent.length >= limit) {
      const retryAfterSeconds = Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000));
      await this.ctx.storage.put(CALLS_KEY, recent); // drop the expired entries
      return { allowed: false, remaining: 0, retryAfterSeconds };
    }
    const calls = [...recent, now];
    await this.ctx.storage.put(CALLS_KEY, calls);
    return { allowed: true, remaining: limit - calls.length, retryAfterSeconds: 0 };
  }

  /**
   * The alarm the object set for itself. It runs even if no request arrives, waking the object up.
   * It clears a draft untouched for 24 hours; if the draft changed since, it waits for the new time.
   */
  async alarm(): Promise<void> {
    const draft = await this.getDraft();
    if (draft && Date.now() - draft.updatedAt < DRAFT_TTL_MS) {
      await this.ctx.storage.setAlarm(draft.updatedAt + DRAFT_TTL_MS);
      return;
    }
    // Nothing worth keeping: delete everything, so an idle user's object holds no storage at all.
    await this.ctx.storage.deleteAll();
  }

  /** Saves the draft and moves the clean-up alarm to 24 hours after this change. */
  private async saveDraft(draft: Draft): Promise<void> {
    await this.ctx.storage.put(DRAFT_KEY, draft);
    await this.ctx.storage.setAlarm(draft.updatedAt + DRAFT_TTL_MS);
  }
}
