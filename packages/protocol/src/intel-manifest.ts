import { z } from 'zod';
import { INTEL_MANIFEST } from './config.js';

/**
 * Ticket 485: the referral manifest, as typed schemas, a validating reader and the table-driven defaults.
 * Pure on purpose (no file or process access): the host supplies "does this path exist" and the clock.
 */
const L = INTEL_MANIFEST.limits;

const Id = z.string().min(1).max(L.idMax).regex(/^[a-z0-9][a-z0-9-]*$/, 'lowercase letters, digits and dashes');
const Title = z.string().trim().min(1).max(L.titleMax);
const Note = z.string().trim().max(L.noteMax);
const Name = z.string().trim().min(1).max(L.nameMax);

/** A path inside the folder the manifest belongs to: relative, forward slashes, no `..`, no home shortcut, no control characters. */
export function isSafeRelativePath(p: string): boolean {
  if (p.length === 0 || p.length > L.refMax) return false;
  if (p.startsWith('/') || p.startsWith('~') || p.includes('\\') || /[\u0000-\u001f]/.test(p) || /^[a-zA-Z]:/.test(p)) return false;
  return !p.split('/').some((seg) => seg === '..');
}
/** An absolute folder path with no `..` and no control characters. */
export function isSafeAbsolutePath(p: string): boolean {
  if (p.length === 0 || p.length > L.refMax || !p.startsWith('/') || p.includes('\\') || /[\u0000-\u001f]/.test(p)) return false;
  return !p.split('/').some((seg) => seg === '..');
}

const RelPath = z.string().refine(isSafeRelativePath, 'must be a relative path with no ".." and no home shortcut');
const AbsPath = z.string().refine(isSafeAbsolutePath, 'must be an absolute path with no ".."');
const HttpsUrl = z.string().max(L.refMax).refine((u) => {
  try { return new URL(u).protocol === 'https:'; } catch { return false; }
}, 'must be an https URL');

export const IntelRef = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('file'), path: RelPath }),
  z.strictObject({ type: z.literal('url'), url: HttpsUrl }),
  z.strictObject({ type: z.literal('ask'), text: z.string().trim().min(1).max(L.noteMax) }),
]);
export type IntelRef = z.infer<typeof IntelRef>;

export const IntelPointer = z.strictObject({
  id: Id,
  kind: z.enum(INTEL_MANIFEST.kinds),
  title: Title,
  ref: IntelRef,
  tag: z.enum(INTEL_MANIFEST.tags),
  note: Note.optional(),
});
export type IntelPointer = z.infer<typeof IntelPointer>;

const uniqueIds = (ps: readonly { id: string }[]): boolean => new Set(ps.map((p) => p.id)).size === ps.length;
const Pointers = z.array(IntelPointer).max(L.pointersMax).refine(uniqueIds, 'pointer ids must be unique');
const Stamp = z.number().int().nonnegative();

export const IntelProjectManifest = z.strictObject({
  schema: z.literal(INTEL_MANIFEST.schemas.project),
  version: z.literal(INTEL_MANIFEST.version),
  generatedAt: Stamp,
  project: z.strictObject({ id: z.string().min(1).max(64), name: Name }),
  pointers: Pointers,
});
export type IntelProjectManifest = z.infer<typeof IntelProjectManifest>;

export const IntelRootManifest = z.strictObject({
  schema: z.literal(INTEL_MANIFEST.schemas.root),
  version: z.literal(INTEL_MANIFEST.version),
  generatedAt: Stamp,
  /** Projects that opted in: where the folder is and where its manifest sits (relative to the root manifest's folder). */
  projects: z.array(z.strictObject({ id: z.string().min(1).max(64), name: Name, folder: AbsPath, manifest: RelPath })).max(L.projectsMax)
    .refine(uniqueIds, 'project ids must be unique'),
  pointers: Pointers,
});
export type IntelRootManifest = z.infer<typeof IntelRootManifest>;

export type IntelManifest = IntelProjectManifest | IntelRootManifest;
export type IntelReadResult =
  | { ok: true; level: 'root' | 'project'; manifest: IntelManifest }
  | { ok: false; errors: string[] };

const fail = (...errors: string[]): IntelReadResult => ({ ok: false, errors });
const issues = (e: z.ZodError): string[] => e.issues.slice(0, 8).map((i) => `${i.path.length ? i.path.join('.') : 'manifest'}: ${i.message}`);

/**
 * Reads a manifest from JSON text or an already parsed value. Never throws; a wrong shape, an unknown or newer version, an oversize
 * text or an unsafe path gives `{ ok: false, errors }`, never a half-filled manifest.
 */
export function readIntelManifest(input: unknown): IntelReadResult {
  let raw = input;
  if (typeof input === 'string') {
    if (input.length > L.bytesMax) return fail(`manifest is larger than ${L.bytesMax} bytes`);
    try { raw = JSON.parse(input) as unknown; } catch { return fail('manifest is not valid JSON'); }
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return fail('manifest must be a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.version === 'number' && o.version !== INTEL_MANIFEST.version) {
    return fail(o.version > INTEL_MANIFEST.version ? `manifest version ${o.version} is newer than this reader understands (${INTEL_MANIFEST.version})` : `manifest version ${o.version} is not supported (${INTEL_MANIFEST.version})`);
  }
  if (o.schema === INTEL_MANIFEST.schemas.project) {
    const r = IntelProjectManifest.safeParse(raw);
    return r.success ? { ok: true, level: 'project', manifest: r.data } : fail(...issues(r.error));
  }
  if (o.schema === INTEL_MANIFEST.schemas.root) {
    const r = IntelRootManifest.safeParse(raw);
    return r.success ? { ok: true, level: 'root', manifest: r.data } : fail(...issues(r.error));
  }
  return fail(`schema must be "${INTEL_MANIFEST.schemas.root}" or "${INTEL_MANIFEST.schemas.project}"`);
}

/** The pointers another CLI may be told about: `shareable` only. */
export function shareablePointers(m: Pick<IntelManifest, 'pointers'>): IntelPointer[] {
  return m.pointers.filter((p) => p.tag === 'shareable');
}

export interface ProjectManifestInput {
  id: string;
  name: string;
  now: number;
  /** True when the path (relative to the project folder; a trailing slash asks for a folder) exists. */
  exists: (relativePath: string) => boolean;
}

/** The default project manifest from the config table: one pointer per entry whose first existing candidate is found, plus the "ask" line. */
export function buildProjectManifest(input: ProjectManifestInput): IntelProjectManifest {
  const pointers: IntelPointer[] = [];
  for (const d of INTEL_MANIFEST.projectPointers) {
    const hit = d.candidates.find((c) => input.exists(c));
    if (hit === undefined) continue;
    pointers.push({ id: d.id, kind: d.kind, title: d.title, note: d.note, tag: d.tag, ref: { type: 'file', path: hit } });
  }
  pointers.push({ id: INTEL_MANIFEST.copy.askId, kind: 'other', title: INTEL_MANIFEST.copy.askTitle, tag: INTEL_MANIFEST.defaultTag, ref: { type: 'ask', text: INTEL_MANIFEST.copy.askText } });
  return { schema: INTEL_MANIFEST.schemas.project, version: INTEL_MANIFEST.version, generatedAt: input.now, project: { id: input.id, name: input.name }, pointers };
}

export interface RootManifestInput {
  now: number;
  projects: { id: string; name: string; folder: string; manifest: string }[];
}
export function buildRootManifest(input: RootManifestInput): IntelRootManifest {
  return {
    schema: INTEL_MANIFEST.schemas.root, version: INTEL_MANIFEST.version, generatedAt: input.now, projects: input.projects,
    pointers: [...(INTEL_MANIFEST.rootPointers as readonly IntelPointer[])],
  };
}
