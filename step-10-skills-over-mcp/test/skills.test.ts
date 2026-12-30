// Skills over MCP (src/skills.ts): the shared monthly-sales-review skill is listed, fetched and read
// through the SDK's extension, its digest matches the bytes served, and every answer is private.
import { describe, expect, it } from "vitest";
import { SKILL_PREFIX } from "../src/skills";
import { rpc } from "./mcp-client";

const REVIEW = `skill://${SKILL_PREFIX}/monthly-sales-review/SKILL.md`;

interface SkillEntry { uri: string; frontmatter: { name: string; description: string }; resources: { uri: string; digest: string; size: number }[] }

async function sha256(text: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return `sha256:${[...hash].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

describe("the shared monthly-sales-review skill", () => {
  it("declares the skills extension when the client discovers the server", async () => {
    const { message } = await rpc("server/discover");
    expect(message.result.capabilities.extensions).toHaveProperty(["io.modelcontextprotocol/skills"]);
  });

  it("is listed with its name, description and file manifest, as a private answer", async () => {
    const { message } = await rpc("skills/list");
    expect(message.result.cacheScope).toBe("private");
    const review = (message.result.skills as SkillEntry[]).find((s) => s.uri === REVIEW);
    expect(review?.frontmatter.name).toBe("monthly-sales-review");
    expect(review?.frontmatter.description).toMatch(/get_sales_summary/);
    expect(review?.resources.map((r) => r.uri)).toEqual([REVIEW]);
  });

  it("is returned by skills/get, and an unknown skill is an invalid-params error", async () => {
    const got = await rpc("skills/get", { uri: REVIEW });
    expect(got.message.result.skill.uri).toBe(REVIEW);
    expect(got.message.result.cacheScope).toBe("private");
    const unknown = await rpc("skills/get", { uri: `skill://${SKILL_PREFIX}/made-up/SKILL.md` });
    expect(unknown.message.error?.code).toBe(-32602);
  });

  it("serves SKILL.md through resources/read with exactly the size and digest the manifest promises", async () => {
    const entry = (await rpc("skills/get", { uri: REVIEW })).message.result.skill as SkillEntry;
    const { message } = await rpc("resources/read", { uri: REVIEW });
    const [file] = message.result.contents as { uri: string; text: string }[];
    expect(file.text).toMatch(/^---\nname: monthly-sales-review/);
    expect(new TextEncoder().encode(file.text).length).toBe(entry.resources[0].size);
    expect(await sha256(file.text)).toBe(entry.resources[0].digest);
    expect(message.result.cacheScope).toBe("private");
  });
});
