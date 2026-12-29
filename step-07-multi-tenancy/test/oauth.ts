import { exports } from "cloudflare:workers";

const BASE = "https://example.com";
const REDIRECT = "https://client.example.com/callback";
const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const call = (path: string, init?: RequestInit) => exports.default.fetch(new URL(path, BASE), init);

/** Better Auth answers script requests with { url } instead of a 302; accept either. */
async function nextUrl(res: Response): Promise<string> {
  const location = res.headers.get("location");
  if (location) return location;
  const body = (await res.json()) as { url?: string; message?: string };
  if (!body.url) throw new Error(`No redirect (${res.status}): ${body.message ?? JSON.stringify(body)}`);
  return body.url;
}

let clientId: string | undefined;

/** Registers one public test client (Dynamic Client Registration, the spec's fallback path). */
async function testClient(): Promise<string> {
  if (clientId) return clientId;
  const res = await call("/api/auth/oauth2/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "vitest",
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
  });
  clientId = ((await res.json()) as { client_id: string }).client_id;
  return clientId;
}

export interface SignedIn {
  token: string;
  userId: string;
  orgId: string;
  email: string;
}

const PASSWORD = "correct-horse-battery";
const json = { "content-type": "application/json", origin: BASE };
const cookiesOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

/**
 * Runs the whole OAuth sign-in the way Claude or ChatGPT does: authorize (PKCE, resource indicator),
 * sign in or sign up on the login page, pick a company if the user has several, accept consent,
 * then exchange the code for a token.
 * @param account  sign up a new user with this name, or sign in an existing user by email
 * @param pickOrgId  the company to choose on the company picker (a user in several companies sees it)
 */
async function oauthFlow(account: { signUp: string } | { signIn: string }, pickOrgId?: string): Promise<SignedIn> {
  const client = await testClient();
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const authorize = new URL("/api/auth/oauth2/authorize", BASE);
  for (const [k, v] of Object.entries({
    response_type: "code", client_id: client, redirect_uri: REDIRECT, scope: "openid profile email offline_access",
    state: "test", code_challenge: challenge, code_challenge_method: "S256", resource: `${BASE}/mcp`,
  })) authorize.searchParams.set(k, v);

  const login = new URL(await nextUrl(await call(authorize.href, { redirect: "manual" })), BASE);
  const email = "signUp" in account ? `${account.signUp.toLowerCase()}-${crypto.randomUUID()}@example.com` : account.signIn;
  const authRes = "signUp" in account
    ? await call("/api/auth/sign-up/email", { method: "POST", headers: json, body: JSON.stringify({ name: account.signUp, email, password: PASSWORD, oauth_query: login.search.slice(1) }) })
    : await call("/api/auth/sign-in/email", { method: "POST", headers: json, body: JSON.stringify({ email, password: PASSWORD, oauth_query: login.search.slice(1) }) });
  const cookie = cookiesOf(authRes);
  let next = new URL(await nextUrl(authRes), BASE);

  if (next.pathname === "/select-company") {
    // The company picker: choose a company, then continue, exactly as src/pages.ts does.
    if (!pickOrgId) throw new Error("This user belongs to several companies: pass the one to pick");
    const set = await call("/api/auth/organization/set-active", { method: "POST", headers: { ...json, cookie }, body: JSON.stringify({ organizationId: pickOrgId }) });
    if (!set.ok) throw new Error(`set-active failed: ${set.status}`);
    const updated = cookiesOf(set) || cookie;
    const cont = await call("/api/auth/oauth2/continue", { method: "POST", headers: { ...json, cookie: updated }, body: JSON.stringify({ postLogin: true, oauth_query: next.search.slice(1) }) });
    next = new URL(await nextUrl(cont), BASE);
    if (next.pathname === "/select-company") throw new Error("The company picker looped back to itself");
    return finish(client, verifier, next, updated, email);
  }
  return finish(client, verifier, next, cookie, email);
}

/** Accepts consent (if asked) and exchanges the code for a token. */
async function finish(client: string, verifier: string, next: URL, cookie: string, email: string): Promise<SignedIn> {
  let codeUrl = next;
  if (next.pathname === "/consent") {
    const consentRes = await call("/api/auth/oauth2/consent", { method: "POST", headers: { ...json, cookie }, body: JSON.stringify({ accept: true, oauth_query: next.search.slice(1) }) });
    codeUrl = new URL(await nextUrl(consentRes));
  }
  const code = codeUrl.searchParams.get("code");
  if (!code) throw new Error(`No authorization code (ended at ${codeUrl.pathname})`);
  const tokenRes = await call("/api/auth/oauth2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: client, code_verifier: verifier, resource: `${BASE}/mcp` }),
  });
  const { access_token } = (await tokenRes.json()) as { access_token: string };
  const claims = JSON.parse(atob(access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  return { token: access_token, userId: claims.sub, orgId: claims.org_id, email };
}

/** A brand-new user (and their own new company), signed in through OAuth. */
export const signUp = (name: string): Promise<SignedIn> => oauthFlow({ signUp: name });

/** An existing user signing in again, choosing pickOrgId on the company picker if they have several. */
export const signIn = (email: string, pickOrgId?: string): Promise<SignedIn> => oauthFlow({ signIn: email }, pickOrgId);

/** A plain browser session cookie (no OAuth), as the invitation page uses. */
export async function browserSession(email: string): Promise<string> {
  const res = await call("/api/auth/sign-in/email", { method: "POST", headers: json, body: JSON.stringify({ email, password: PASSWORD }) });
  if (!res.ok) throw new Error(`sign-in failed: ${res.status}`);
  return cookiesOf(res);
}

/** Calls the server with a browser session, for Better Auth endpoints the invitation page uses. */
export const browserCall = (path: string, cookie: string, body?: unknown) =>
  call(path, body === undefined ? { headers: { cookie } } : { method: "POST", headers: { ...json, cookie }, body: JSON.stringify(body) });
