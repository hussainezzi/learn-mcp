import { describe, expect, it } from "vitest";
import { callTool, rpc } from "./mcp-client";

const MISSING_ID = "00000000-0000-4000-8000-000000000000";

async function createNote(title: string, tags: string[]) {
  const created = await callTool("create_note", { title, body: `${title}: the full note text.`, tags });
  return created.structuredContent.id as string;
}

describe("notes as resources", () => {
  it("offers the note://{id} resource template", async () => {
    const { message } = await rpc("resources/templates/list");
    const templates = message.result.resourceTemplates.map((t: { uriTemplate: string }) => t.uriTemplate);
    expect(templates).toContain("note://{id}");
  });

  it("lists a new note as a resource and reads its text", async () => {
    const id = await createNote("Lahore Traders: samples Monday", ["lahore-traders"]);

    const { message: list } = await rpc("resources/list");
    const resource = list.result.resources.find((r: { uri: string }) => r.uri === `note://${id}`);
    expect(resource).toMatchObject({ name: "Lahore Traders: samples Monday", mimeType: "text/markdown" });

    const { message: read } = await rpc("resources/read", { uri: `note://${id}` });
    const [content] = read.result.contents;
    expect(content.uri).toBe(`note://${id}`);
    expect(content.text).toContain("# Lahore Traders: samples Monday");
    expect(content.text).toContain("Tags: lahore-traders");
  });

  it.each([
    ["a note that does not exist", `note://${MISSING_ID}`],
    ["an ID that is not a UUID", "note://not-a-uuid"],
  ])("returns an error for %s", async (_label, uri) => {
    const { message } = await rpc("resources/read", { uri });
    expect(message.result).toBeUndefined();
    expect(message.error).toBeDefined();
  });

  it("drops a deleted note from the resource list", async () => {
    const id = await createNote("Multan Mart: call back", []);
    await callTool("delete_note", { id });
    const { message } = await rpc("resources/list");
    expect(message.result.resources.map((r: { uri: string }) => r.uri)).not.toContain(`note://${id}`);
  });
});

describe("summarize_notes prompt", () => {
  it("is listed with an optional tag argument", async () => {
    const { message } = await rpc("prompts/list");
    const prompt = message.result.prompts.find((p: { name: string }) => p.name === "summarize_notes");
    expect(prompt).toBeDefined();
    expect(prompt.arguments).toEqual([expect.objectContaining({ name: "tag", required: false })]);
  });

  it("asks for all notes when no tag is given", async () => {
    const { message } = await rpc("prompts/get", { name: "summarize_notes", arguments: {} });
    const text: string = message.result.messages[0].content.text;
    expect(text).toContain("all my account notes");
    expect(text).toContain("list_notes");
    expect(text).toContain("get_note");
  });

  it("narrows to one tag, lowercased", async () => {
    const { message } = await rpc("prompts/get", { name: "summarize_notes", arguments: { tag: "Karachi-Foods" } });
    expect(message.result.messages[0].content.text).toContain('tagged "karachi-foods"');
  });

  it("rejects a tag that is not one lowercase word", async () => {
    const { message } = await rpc("prompts/get", { name: "summarize_notes", arguments: { tag: "two words!" } });
    expect(message.error).toBeDefined();
  });
});
