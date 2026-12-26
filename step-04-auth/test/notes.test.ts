import { describe, expect, it } from "vitest";
import { callTool, rpc } from "./mcp-client";

const MISSING_ID = "00000000-0000-4000-8000-000000000000";

describe("notes toolset", () => {
  it("lists the four notes tools and the admin tool, with the right annotations", async () => {
    const { message } = await rpc("tools/list");
    const tools = Object.fromEntries(message.result.tools.map((t: { name: string }) => [t.name, t]));
    expect(Object.keys(tools).sort()).toEqual(["create_note", "delete_note", "get_note", "list_company_members", "list_notes"]);
    expect(tools.list_notes.annotations.readOnlyHint).toBe(true);
    expect(tools.get_note.annotations.readOnlyHint).toBe(true);
    expect(tools.delete_note.annotations.destructiveHint).toBe(true);
    expect(tools.create_note.annotations.readOnlyHint).toBe(false);
    for (const tool of Object.values(tools) as { description: string; outputSchema: unknown }[]) {
      expect(tool.description.length).toBeGreaterThan(40);
      expect(tool.outputSchema).toBeDefined();
    }
  });

  it("creates, lists, reads and deletes a note", async () => {
    const created = await callTool("create_note", {
      title: "Karachi Foods: price list Friday",
      body: "Called Ali at Karachi Foods, wants a price list on Friday.",
      tags: ["Karachi-Foods", "follow-up", "follow-up"],
    });
    expect(created.isError).toBeFalsy();
    const { id } = created.structuredContent;
    expect(created.structuredContent.tags).toEqual(["karachi-foods", "follow-up"]);

    const listed = await callTool("list_notes", {});
    expect(listed.structuredContent.notes.map((n: { id: string }) => n.id)).toContain(id);
    expect(listed.structuredContent.notes[0]).not.toHaveProperty("body");

    const read = await callTool("get_note", { id });
    expect(read.structuredContent.body).toContain("price list on Friday");

    const deleted = await callTool("delete_note", { id });
    expect(deleted.structuredContent).toEqual({ id, deleted: true });

    const gone = await callTool("get_note", { id });
    expect(gone.isError).toBe(true);
    expect(gone.content[0].text).toContain("list_notes");
  });

  it("returns a recoverable error when deleting a note that does not exist", async () => {
    const result = await callTool("delete_note", { id: MISSING_ID });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/No account note has ID .* Call list_notes/);
  });

  it.each([
    ["an empty title", "create_note", { title: "  ", body: "x" }, "title"],
    ["a body over 2000 characters", "create_note", { title: "t", body: "x".repeat(2001) }, "body"],
    ["six tags", "create_note", { title: "t", body: "b", tags: ["a", "b", "c", "d", "e", "f"] }, "tags"],
    ["an ID that is not a UUID", "get_note", { id: "note-1" }, "id"],
    ["a limit above 50", "list_notes", { limit: 500 }, "limit"],
  ])("rejects %s with a recoverable error naming the field", async (_label, tool, args, field) => {
    const result = await callTool(tool, args);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(`${field}:`);
  });

  it("keeps 20 concurrent create_note calls separate", async () => {
    const titles = Array.from({ length: 20 }, (_, i) => `Customer ${i}`);
    const results = await Promise.all(titles.map((title) => callTool("create_note", { title, body: `Note for ${title}` })));
    results.forEach((r, i) => {
      expect(r.structuredContent.title).toBe(titles[i]);
      expect(r.structuredContent.body).toBe(`Note for ${titles[i]}`);
    });
    expect(new Set(results.map((r) => r.structuredContent.id)).size).toBe(20);
  });

  it("answers 404 off the /mcp route", async () => {
    const { exports } = await import("cloudflare:workers");
    expect((await exports.default.fetch("https://example.com/")).status).toBe(404);
  });
});
