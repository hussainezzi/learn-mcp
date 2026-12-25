/** A small repository over Workers KV. Every copy of the Worker reads the same namespace. */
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

const KEY_PREFIX = "note:";
const keyFor = (id: string) => `${KEY_PREFIX}${id}`;

export async function createNote(kv: KVNamespace, input: Omit<Note, "id" | "createdAt">): Promise<Note> {
  const note: Note = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), ...input };
  const summary: NoteSummary = { id: note.id, title: note.title, tags: note.tags, createdAt: note.createdAt };
  // The summary rides in KV metadata so list_notes needs one list call, not one read per note.
  await kv.put(keyFor(note.id), JSON.stringify(note), { metadata: summary });
  return note;
}

export async function getNote(kv: KVNamespace, id: string): Promise<Note | null> {
  return kv.get<Note>(keyFor(id), "json");
}

export async function listNotes(
  kv: KVNamespace,
  limit: number,
  cursor?: string,
): Promise<{ notes: NoteSummary[]; nextCursor: string | null }> {
  const page = await kv.list<NoteSummary>({ prefix: KEY_PREFIX, limit, cursor });
  const notes = page.keys.flatMap((k) => (k.metadata ? [k.metadata] : []));
  return { notes, nextCursor: page.list_complete ? null : page.cursor };
}

/** Returns false when there was nothing to delete. */
export async function deleteNote(kv: KVNamespace, id: string): Promise<boolean> {
  const existing = await kv.get(keyFor(id));
  if (existing === null) return false;
  await kv.delete(keyFor(id));
  return true;
}
