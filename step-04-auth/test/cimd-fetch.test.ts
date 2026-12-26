import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchClientMetadataResource } from "../src/cimd-fetch";

const DOC = "https://claude.ai/oauth/client.json";

function stubFetch(status: number) {
  const fake = vi.fn(async () => new Response(status === 304 ? null : "{}", { status }));
  vi.stubGlobal("fetch", fake);
  return fake;
}

afterEach(() => vi.unstubAllGlobals());

describe("CIMD metadata fetcher", () => {
  it.each([301, 302, 303, 307, 308])("refuses a %i redirect instead of following it", async (status) => {
    stubFetch(status);
    await expect(fetchClientMetadataResource(DOC)).rejects.toThrow(/redirect/);
  });

  it("lets 304 Not Modified through, so a cached document can be revalidated", async () => {
    stubFetch(304);
    const res = await fetchClientMetadataResource(DOC, { headers: { "if-none-match": '"abc"' } });
    expect(res.status).toBe(304);
  });

  it("asks fetch never to follow redirects", async () => {
    const fake = stubFetch(200);
    await fetchClientMetadataResource(DOC);
    expect(fake).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({ redirect: "manual" }));
  });

  it.each(["http://claude.ai/client.json", "https://127.0.0.1/client.json", "https://10.0.0.5/client.json", "https://[::1]/client.json"])(
    "refuses %s (not HTTPS or not a public host)",
    async (url) => {
      const fake = stubFetch(200);
      await expect(fetchClientMetadataResource(url)).rejects.toThrow();
      expect(fake).not.toHaveBeenCalled();
    },
  );
});
