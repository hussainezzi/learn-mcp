import { isPublicRoutableHost } from "@better-auth/core/utils/host";

/** Redirect statuses a metadata document fetch must refuse. 304 Not Modified is not one of them. */
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const FETCH_TIMEOUT_MS = 5000;

/**
 * Fetches a Client ID Metadata Document (the URL an AI app uses as its client_id) on Workers.
 *
 * `@better-auth/cimd/node` can't run here (it uses Node's DNS and https modules), so this is the
 * Workers version of the same rules:
 * - HTTPS only, and the host must be public: IP literals for loopback, private or special-use
 *   ranges are refused. (Workers' fetch also can't reach private networks.)
 * - Redirects (301, 302, 303, 307, 308) are refused, never followed, so a document can't bounce
 *   the fetch somewhere else. 304 passes through, because Better Auth revalidates its cached
 *   copy with If-None-Match.
 * - A timeout, so a slow host can't hold the sign-in open.
 */
export async function fetchClientMetadataResource(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input.toString());
  if (url.protocol !== "https:") {
    throw new TypeError(`Client metadata must be served over HTTPS: ${url.href}`);
  }
  if (!isPublicRoutableHost(url.hostname)) {
    throw new TypeError(`Client metadata host is not public: ${url.hostname}`);
  }

  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  const response = await fetch(url, { ...init, redirect: "manual", signal });

  if (REDIRECT_STATUSES.has(response.status)) {
    throw new TypeError(`Client metadata fetch was redirected (${response.status}); redirects are refused`);
  }
  return response;
}
