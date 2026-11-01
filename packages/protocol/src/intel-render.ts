import { INTEL_POINTERS, PRODUCT_NAME } from './config.js';
import { shareablePointers, type IntelPointer, type IntelProjectManifest, type IntelRootManifest } from './intel-manifest.js';

/**
 * Ticket 487: pure text for the opt-in pointer files. No file access: the host reads and writes, this decides what the text is,
 * whether a file may be changed at all, and how to take back exactly what was added.
 */
const P = INTEL_POINTERS;

export const estimateTokens = (text: string): number => Math.ceil(text.length / P.charsPerToken);
const lines = (t: string): string[] => t.replace(/\n$/, '').split('\n');

function pointerLine(p: IntelPointer): string {
  const note = p.note ? ` (${p.note})` : '';
  if (p.ref.type === 'file') return `- ${p.title}: \`${p.ref.path}\`${note}`;
  if (p.ref.type === 'url') return `- ${p.title}: ${p.ref.url}${note}`;
  return `- ${p.ref.text}`;
}

export interface BlockPaths { manifest?: string | undefined; rootStub?: string | undefined }

/** The block added to a project's AGENTS.md: shareable pointers only (claude-only and private ones never appear). */
export function renderAgentsBlock(m: IntelProjectManifest, paths: BlockPaths = {}): string {
  const body = shareablePointers(m);
  const ask = body.filter((p) => p.ref.type === 'ask');
  const rest = body.filter((p) => p.ref.type !== 'ask');
  return [
    P.markers.begin, P.block.heading, '', P.block.intro(PRODUCT_NAME), '',
    ...rest.map(pointerLine),
    ...(paths.manifest ? [P.block.indexLine(paths.manifest)] : []),
    ...(paths.rootStub ? [P.block.ownerLine(paths.rootStub)] : []),
    ...ask.map(pointerLine),
    P.markers.end,
  ].join('\n');
}

/** The owner-level stub: which projects opted in, and where each one's manifest is. */
export function renderRootStub(root: IntelRootManifest, manifestDir: string): string {
  const rows = root.projects.map((p) => P.rootStub.projectLine(p.name, p.folder, `${manifestDir}/${p.manifest}`));
  return [P.rootStub.title, '', P.rootStub.intro(PRODUCT_NAME), '', ...(rows.length > 0 ? rows : [P.rootStub.none]), ...root.pointers.map(pointerLine)].join('\n') + '\n';
}

export type FileAction = 'create' | 'append' | 'update' | 'unchanged' | 'blocked';
export interface FilePlan {
  action: FileAction;
  /** Why nothing is written (blocked only). */
  reason?: string;
  /** The whole file after the change (unchanged and blocked: the file as it is). */
  after: string;
  /** Lines that go out of the file and lines that come in: the diff, shown before anything is written. */
  removed: string[];
  added: string[];
}

interface Region { start: number; end: number }
/** The two lines that delimit an added block (IDX-736: the shared-instructions block uses its own pair). */
export interface BlockMarkers { begin: string; end: string }
/** The block's place in a text: `null` = none, `'bad'` = markers that do not pair up exactly once. */
function findRegion(text: string, m: BlockMarkers = P.markers): Region | null | 'bad' {
  const b = text.indexOf(m.begin);
  const e = text.indexOf(m.end);
  if (b < 0 && e < 0) return null;
  if (b < 0 || e < 0 || e < b) return 'bad';
  if (text.indexOf(m.begin, b + 1) >= 0 || text.indexOf(m.end, e + 1) >= 0) return 'bad';
  return { start: b, end: e + m.end.length };
}

/** What writing `block` into a file (`null` = no file yet) would do. Never replaces anything outside the markers. */
export function planAgentsFile(existing: string | null, block: string): FilePlan {
  return planBlockFile(existing, block, P.markers, P.maxExistingBytes);
}

/** The same plan for any marker pair and size cap (IDX-736 reuses it for GEMINI.md). */
export function planBlockFile(existing: string | null, block: string, markers: BlockMarkers, maxBytes: number): FilePlan {
  const blockLines = lines(block);
  if (existing === null) return { action: 'create', after: `${block}\n`, removed: [], added: blockLines };
  if (existing.length > maxBytes) return { action: 'blocked', reason: `the file is larger than ${maxBytes} bytes`, after: existing, removed: [], added: [] };
  const r = findRegion(existing, markers);
  if (r === 'bad') return { action: 'blocked', reason: 'the begin and end markers do not pair up; fix or delete them by hand', after: existing, removed: [], added: [] };
  if (r === null) {
    const sep = existing === '' ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
    return { action: 'append', after: `${existing}${sep}${block}\n`, removed: [], added: blockLines };
  }
  const old = existing.slice(r.start, r.end);
  if (old === block) return { action: 'unchanged', after: existing, removed: [], added: [] };
  return { action: 'update', after: existing.slice(0, r.start) + block + existing.slice(r.end), removed: lines(old), added: blockLines };
}

export interface RemovePlan {
  /** The file had no block (nothing to take back). */
  changed: boolean;
  /** The text left. */
  text: string;
  /** Delete the file: the app created it and nothing else is in it. */
  deleteFile: boolean;
  blocked?: string;
}

/** Takes out only the block (and the blank line the append added before it). */
export function removeAgentsBlock(existing: string, createdByApp: boolean): RemovePlan {
  return removeBlock(existing, createdByApp, P.markers);
}

/** The same takeback for any marker pair. */
export function removeBlock(existing: string, createdByApp: boolean, markers: BlockMarkers): RemovePlan {
  const r = findRegion(existing, markers);
  if (r === null) return { changed: false, text: existing, deleteFile: false };
  if (r === 'bad') return { changed: false, text: existing, deleteFile: false, blocked: 'the begin and end markers do not pair up; delete the lines by hand' };
  let before = existing.slice(0, r.start);
  let after = existing.slice(r.end).replace(/^\r?\n/, '');
  if (before.endsWith('\n\n')) before = before.slice(0, -1);
  if (before === '') after = after.replace(/^(\r?\n)+/, '');
  const text = before + after;
  return { changed: true, text, deleteFile: createdByApp && text.trim() === '' };
}
