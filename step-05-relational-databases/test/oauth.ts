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
}

/**
 * Runs the whole OAuth sign-in the way Claude or ChatGPT does: authorize (PKCE, resource
 * indicator), sign up on the login page, accept consent, exchange the code for a token.
 */
export async function signUp(name: string): Promise<SignedIn> {
  const client = await testClient();
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const authorize = new URL("/api/auth/oauth2/authorize", BASE);
  for (const [k, v] of Object.entries({
    response_type: "code", client_id: client, redirect_uri: REDIRECT, scope: "openid profile email offline_access",
    state: "test", code_challenge: challenge, code_challenge_method: "S256", resource: `${BASE}/mcp`,
  })) authorize.searchParams.set(k, v);

  const login = new URL(await nextUrl(await call(authorize.href, { redirect: "manual" })), BASE);
  const email = `${name.toLowerCase()}-${crypto.randomUUID()}@example.com`;
  const signUpRes = await call("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify({ name, email, password: "correct-horse-battery", oauth_query: login.search.slice(1) }),
  });
  const cookie = signUpRes.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const consent = new URL(await nextUrl(signUpRes), BASE);

  const consentRes = await call("/api/auth/oauth2/consent", {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE, cookie },
    body: JSON.stringify({ accept: true, oauth_query: consent.search.slice(1) }),
  });
  const code = new URL(await nextUrl(consentRes)).searchParams.get("code")!;

  const tokenRes = await call("/api/auth/oauth2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: client, code_verifier: verifier, resource: `${BASE}/mcp` }),
  });
  const { access_token } = (await tokenRes.json()) as { access_token: string };
  const claims = JSON.parse(atob(access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  return { token: access_token, userId: claims.sub, orgId: claims.org_id };
}
