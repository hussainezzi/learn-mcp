/**
 * A small repository over Workers KV. Every copy of the Worker reads the same namespace.
 * Every key starts with the owner's prefix (org:<orgId>:user:<userId>:), and every list is
 * limited to that prefix, so one user can never read, list or delete another user's notes.
 */
export interface Note {
  id: string;
  title: string;
  body: string;
  tags: string[];
  createdAt: string;
}

export interface NoteSummary {
  id: string;
  title: string;
  tags: string[];
  createdAt: string;
}

/** The KV namespace plus the owner prefix: everything one user may touch. */
export interface NotesScope {
  kv: KVNamespace;
  owner: string;
}

const notePrefix = (s: NotesScope) => `${s.owner}note:`;
const keyFor = (s: NotesScope, id: string) => `${notePrefix(s)}${id}`;

export async function createNote(s: NotesScope, input: Omit<Note, "id" | "createdAt">): Promise<Note> {
  const note: Note = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), ...input };
  const summary: NoteSummary = { id: note.id, title: note.title, tags: note.tags, createdAt: note.createdAt };
  // The summary rides in KV metadata so list_notes needs one list call, not one read per note.
  await s.kv.put(keyFor(s, note.id), JSON.stringify(note), { metadata: summary });
  return note;
}

export async function getNote(s: NotesScope, id: string): Promise<Note | null> {
  return s.kv.get<Note>(keyFor(s, id), "json");
}

export async function listNotes(
  s: NotesScope,
  limit: number,
  cursor?: string,
): Promise<{ notes: NoteSummary[]; nextCursor: string | null }> {
  const page = await s.kv.list<NoteSummary>({ prefix: notePrefix(s), limit, cursor });
  const notes = page.keys.flatMap((k) => (k.metadata ? [k.metadata] : []));
  return { notes, nextCursor: page.list_complete ? null : page.cursor };
}

/** Returns false when there was nothing to delete. */
export async function deleteNote(s: NotesScope, id: string): Promise<boolean> {
  const existing = await s.kv.get(keyFor(s, id));
  if (existing === null) return false;
  await s.kv.delete(keyFor(s, id));
  return true;
}
