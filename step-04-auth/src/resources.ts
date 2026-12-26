import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/server";
import { getNote, listNotes, type Note, type NotesScope } from "./notes-store";

/** How many notes resources/list returns. The app or user picks from this list to attach one. */
const LIST_LIMIT = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const noteUri = (id: string) => `note://${id}`;

/** The note as markdown: what the host attaches to the conversation. */
function renderNote(note: Note): string {
  const tags = note.tags.length > 0 ? note.tags.join(", ") : "none";
  return `# ${note.title}\n\nTags: ${tags}\nCreated: ${note.createdAt}\n\n${note.body}\n`;
}

/**
 * Publishes the caller's own account notes as resources at note://{id}. Resources are chosen by the
 * user or the host app (for example "attach"), not by the model, and they are read-only.
 */
export function registerResources(server: McpServer, kv: NotesScope): void {
  const template = new ResourceTemplate("note://{id}", {
    list: async () => {
      const { notes } = await listNotes(kv, LIST_LIMIT);
      return {
        resources: notes.map((n) => ({
          uri: noteUri(n.id),
          name: n.title,
          description: n.tags.length > 0 ? `Account note tagged ${n.tags.join(", ")}` : "Account note",
          mimeType: "text/markdown",
        })),
      };
    },
  });

  server.registerResource(
    "account-note",
    template,
    {
      title: "Account note",
      description: "One sales rep's account note (a customer call, follow-up or thing to remember), as markdown.",
      mimeType: "text/markdown",
    },
    async (uri, { id }) => {
      const noteId = String(id);
      const note = UUID.test(noteId) ? await getNote(kv, noteId) : null;
      if (!note) {
        throw new Error(`No account note at ${uri.href}. List the resources to see the notes that exist.`);
      }
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text: renderNote(note) }] };
    },
  );
}
