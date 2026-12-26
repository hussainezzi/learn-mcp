export type Role = "admin" | "member";

/** Who is calling, resolved once per request from the verified token and the database. */
export interface Identity {
  userId: string;
  orgId: string;
  role: Role;
}

/** Every note key for this user in this company starts with this prefix. */
export const ownerPrefix = (id: Identity) => `org:${id.orgId}:user:${id.userId}:`;

/**
 * Turns verified access-token claims into an Identity. The user comes from `sub` and the company
 * from `org_id`, both inside the signed token, never from a tool argument. The role is read from
 * the membership table on every request, so a removal or demotion takes effect on the next call.
 * Returns null when the token has no company or the user is no longer a member of it.
 */
export async function resolveIdentity(db: D1Database, claims: Record<string, unknown>): Promise<Identity | null> {
  const userId = typeof claims.sub === "string" ? claims.sub : null;
  const orgId = typeof claims.org_id === "string" ? claims.org_id : null;
  if (!userId || !orgId) return null;

  const row = await db
    .prepare(`SELECT "role" FROM "member" WHERE "organizationId" = ? AND "userId" = ?`)
    .bind(orgId, userId)
    .first<{ role: string }>();
  if (!row) return null;

  // A member may hold several roles ("admin,member"); admin wins.
  const role: Role = row.role.split(",").map((r) => r.trim()).includes("admin") ? "admin" : "member";
  return { userId, orgId, role };
}
