// Gets the signed-in user's own UserState object, and enforces the per-user write limit.
import { exports } from "cloudflare:workers";
import type { McpServer } from "@modelcontextprotocol/server";
import { tenantObjectName, type TenantContext } from "./tenant";
import type { Draft, DraftLine, RateDecision } from "./user-state";
import { fail } from "./tools";

/** What the tools may ask a user's object to do (its RPC methods). */
export interface UserStateApi {
  getDraft(): Promise<Draft | null>;
  addToDraft(line: DraftLine, customer?: string): Promise<{ draft: Draft } | { error: string }>;
  clearDraft(): Promise<boolean>;
  hitRateLimit(limit: number, windowMs: number): Promise<RateDecision>;
}

export const WRITE_LIMIT = 20; // write-tool calls per user...
export const WRITE_WINDOW_MS = 60_000; // ...per minute (a sliding window)

/**
 * The object's name: org:<orgId>:user:<userId>, built only from the VERIFIED company and user in the
 * tenant context (from the token), never from tool input. So a user can't reach another user's draft
 * by naming it, and the same user ID in two companies gets two different objects.
 */
export function userStateName(tenant: Pick<TenantContext, "orgId" | "userId">): string {
  return tenantObjectName(tenant, "user", tenant.userId);
}

/** The user's object. The same name always reaches the same single object, wherever it runs. */
export function userStateFor(tenant: Pick<TenantContext, "orgId" | "userId">): UserStateApi {
  // exports.UserState is the namespace Cloudflare creates for the class exported from index.ts.
  // The cast narrows the RPC stub to the four methods the tools use.
  return exports.UserState.getByName(userStateName(tenant)) as unknown as UserStateApi;
}

/** The recoverable error a tool returns when the user is over the limit. */
export function rateLimitedError(decision: RateDecision) {
  return fail(
    `Rate limit reached: at most ${WRITE_LIMIT} changes per user per minute. Nothing was changed. ` +
      `Try again in ${decision.retryAfterSeconds} second(s), and tell the user why there is a short wait.`,
  );
}

type ToolCallback = (...args: unknown[]) => unknown;
type ToolConfig = { annotations?: { readOnlyHint?: boolean } };

/**
 * Makes every write tool registered on this server check the user's rate limit first. It is
 * applied once, before any tool is registered, so a new write tool can't forget the check: any
 * tool not marked readOnlyHint: true is limited. Read-only tools are never counted.
 * Called on the per-request server only, so it never affects another user's server.
 */
export function limitWriteTools(server: McpServer, state: () => UserStateApi): void {
  const register = server.registerTool.bind(server) as (name: string, config: ToolConfig, cb: ToolCallback) => unknown;
  // The SDK's registerTool is generic; this wrapper keeps its arguments and only adds the check.
  (server as unknown as { registerTool: typeof register }).registerTool = (name, config, cb) => {
    if (config.annotations?.readOnlyHint === true) return register(name, config, cb);
    return register(name, config, async (...args: unknown[]) => {
      const decision = await state().hitRateLimit(WRITE_LIMIT, WRITE_WINDOW_MS);
      if (!decision.allowed) return rateLimitedError(decision);
      return cb(...args);
    });
  };
}
