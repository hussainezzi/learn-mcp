// Skills over MCP (book lessons 20.11 and 20.12): packaged instructions the model loads when it needs
// them. The MCP SDK ships the extension (@modelcontextprotocol/server/ext/skills); it answers skills/list
// and skills/get, serves each file at skill://stockroom/<skill>/<file> through resources/read, works out
// every file's sha256 digest and size, checks names and limits, and declares the capability.
// What we still decide, here: WHICH skills each caller may see (the SkillSource below, built per request
// for one company), and the cache scope (private, because the list will hold per-company skills).
// Skill files live in src/skills/<name>/ next to the tools they use, and are built into the Worker.
import { type Skill, type SkillSource, SkillsExtension, skillEntry } from "@modelcontextprotocol/server/ext/skills";
import { loadPlaybook, renderPlaybook } from "./playbook";
import type { DbRunner } from "./sales-tools";
import monthlySalesReview from "./skills/monthly-sales-review/SKILL.md?raw";
import type { TenantContext } from "./tenant";

/** The first part of every skill URI: skill://stockroom/<skill>/SKILL.md. */
export const SKILL_PREFIX = "stockroom";

/** How long a client may reuse a skills answer, and that only this caller may reuse it (never a shared cache). */
export const SKILLS_CACHE = { ttlMs: 60_000, cacheScope: "private" } as const;

/** A skill as files: its folder name and each file's path and content. */
interface SkillFolder { name: string; files: Record<string, string> }

/** Skills every company gets, the same text for all. */
const SHARED_SKILLS: SkillFolder[] = [
  { name: "monthly-sales-review", files: { "SKILL.md": monthlySalesReview } },
];

/** One skill ready to serve: the entry clients see (frontmatter, files, digests) and the file contents. */
interface ServedSkill { entry: Skill; files: Record<string, string> }

async function serve(folder: SkillFolder): Promise<ServedSkill> {
  return { entry: await skillEntry(`${SKILL_PREFIX}/${folder.name}`, folder.files), files: folder.files };
}

// The shared skills never change while the Worker runs, so their digests are worked out once.
let sharedSkills: Promise<ServedSkill[]> | undefined;
const shared = () => (sharedSkills ??= Promise.all(SHARED_SKILLS.map(serve)));

/** The skill and file a skill:// URI points at, e.g. skill://stockroom/monthly-sales-review/SKILL.md. */
function locate(uri: string, skills: ServedSkill[]): { skill: ServedSkill; file: string } | undefined {
  for (const skill of skills) {
    const root = skill.entry.uri.slice(0, -"SKILL.md".length); // skill://stockroom/<name>/
    if (uri.startsWith(root) && uri.slice(root.length) in skill.files) return { skill, file: uri.slice(root.length) };
  }
  return undefined;
}

/** The company-playbook skill's folder name; its URI is the same for every company, its content is not. */
export const PLAYBOOK_SKILL = "company-playbook";

/**
 * The skills one caller may see, as the SDK's SkillSource: the shared skills, plus the caller's own
 * company-playbook when its admin has set one. The company is the tenant context's (from the verified
 * token), never a request argument. list, get and read all answer from the same set, so a URI that
 * isn't in this caller's set can't be fetched or read either. The playbook is read once per request.
 */
function skillSource(tenant: TenantContext, runDb: DbRunner): SkillSource {
  let skills: Promise<ServedSkill[]> | undefined;
  const mine = () => (skills ??= (async () => {
    const playbook = await runDb((db) => loadPlaybook(db, tenant.orgId));
    const own = playbook ? [await serve({ name: PLAYBOOK_SKILL, files: { "SKILL.md": renderPlaybook(playbook) } })] : [];
    return [...(await shared()), ...own];
  })());
  return {
    async list() {
      return { skills: (await mine()).map((s) => s.entry) };
    },
    async get(uri) {
      return (await mine()).find((s) => s.entry.uri === uri)?.entry;
    },
    async read(uri) {
      const found = locate(uri, await mine());
      return found && { text: found.skill.files[found.file], mimeType: "text/markdown" };
    },
  };
}

/** The skills extension for one request's server: new McpServer(info, { extensions: [skillsFor(tenant, runDb)] }). */
export function skillsFor(tenant: TenantContext, runDb: DbRunner): SkillsExtension {
  return new SkillsExtension({ source: skillSource(tenant, runDb), baseUri: `skill://${SKILL_PREFIX}/`, cacheHint: SKILLS_CACHE });
}
