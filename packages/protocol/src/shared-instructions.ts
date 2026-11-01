import { PRODUCT_NAME } from './config.js';
import { SHARED_INSTRUCTIONS as S, type SharedCli, type SharedScope, type SharedTarget } from './config-shared-instructions.js';
import { planBlockFile, removeBlock, type FilePlan } from './intel-render.js';

/**
 * IDX-736: pure text and decisions for Shared instructions. No file access: the host reads and writes; this decides what the
 * pointer text is, whether a file may be changed at all, what the status of a CLI is, and how to take back exactly what was added.
 */

export const estimateInstructionTokens = (text: string): number => Math.ceil(text.length / S.charsPerToken);

export type SharedStatus = keyof typeof S.status;

/** Secret-looking text in a source. Only the kind and the line are returned; the matched text never leaves this function. */
export function scanSecrets(text: string): Array<{ id: string; label: string; line: number }> {
  const out: Array<{ id: string; label: string; line: number }> = [];
  const lines = text.split('\n');
  for (const p of S.secretPatterns) {
    for (let i = 0; i < lines.length; i += 1) {
      if (p.re.test(lines[i]!)) { out.push({ id: p.id, label: p.label, line: i + 1 }); break; }
    }
  }
  return out;
}

export const secretKinds = (found: Array<{ label: string }>): string => [...new Set(found.map((f) => f.label))].join(', ');

/** The first candidate that exists (`exists` answers for one path), or `null`. */
export function pickSource(scope: SharedScope, exists: (rel: string) => boolean): string | null {
  return S.source[scope].find((rel) => exists(rel)) ?? null;
}

/** How a file refers to the source: a relative `./x` for the project, an absolute path for the user scope. */
export const importTarget = (scope: SharedScope, sourceRel: string, absoluteSource: string): string => (scope === 'user' ? absoluteSource : `./${sourceRel}`);

/** The block added to a file the person owns (GEMINI.md). */
export function renderBlock(importPath: string): string {
  return [S.markers.begin, S.blockLines.heading, '', S.blockLines.intro(PRODUCT_NAME), '', S.importLine(importPath), S.markers.end].join('\n');
}

/** The whole rule file IDX creates for Cursor. The sentence in words is a fallback in case the `@` reference does not resolve. */
export function renderCursorRule(sourceRel: string): string {
  return [...S.cursorRule.frontmatter, S.ownedMark, '', `Follow the instructions in \`${sourceRel}\` at the project root.`, '', S.importLine(sourceRel), ''].join('\n');
}

const lines = (t: string): string[] => t.replace(/\n$/, '').split('\n');

/** What writing this target would do. Never replaces anything outside the block, nor a rule file the person wrote. */
export function planTarget(t: SharedTarget, existing: string | null, text: { block: string; rule: string }): FilePlan {
  if (t.how === 'block') return planBlockFile(existing, text.block, S.markers, S.maxFileBytes);
  if (t.how !== 'rule-file') return { action: 'blocked', reason: t.how === 'unavailable' ? (t.reason ?? 'not available') : 'nothing to write', after: existing ?? '', removed: [], added: [] };
  if (existing === null) return { action: 'create', after: text.rule, removed: [], added: lines(text.rule) };
  if (!existing.includes(S.ownedMark)) return { action: 'blocked', reason: 'a file with this name is already there and was not made by the app; it is left alone', after: existing, removed: [], added: [] };
  if (existing === text.rule) return { action: 'unchanged', after: existing, removed: [], added: [] };
  return { action: 'update', after: text.rule, removed: lines(existing), added: lines(text.rule) };
}

export interface Takeback { changed: boolean; text: string; deleteFile: boolean; blocked?: string }

/** Takes back exactly what was added: the block (and the file if the app created it and nothing else is in it), or the rule file. */
export function takeBack(t: SharedTarget, existing: string, createdByApp: boolean): Takeback {
  if (t.how === 'block') return removeBlock(existing, createdByApp, S.markers);
  if (t.how === 'rule-file' && existing.includes(S.ownedMark)) return { changed: true, text: '', deleteFile: true };
  return { changed: false, text: existing, deleteFile: false };
}

export interface StatusInput {
  target: SharedTarget;
  /** The source's path (relative), or null when there is none. */
  source: string | null;
  /** Why the source cannot be used (a link outside, too large, a secret), or null. */
  sourceProblem: string | null;
  /** The plan for the CLI's own file; null for native / shares / unavailable. */
  plan: FilePlan | null;
  /** The CLI's file still holds our block but the source is gone (then the block points at nothing). */
  orphan?: boolean;
}
export interface StatusOut { status: SharedStatus; reason?: string }

/** The one status line per CLI: in sync, out of date, not set up, or not available (with the reason). */
export function sharedStatus(i: StatusInput): StatusOut {
  const { target: t } = i;
  if (t.how === 'unavailable') return { status: 'not-available', reason: t.reason ?? 'not available' };
  if (i.source === null) return i.orphan ? { status: 'out-of-date', reason: 'the file it points at is gone' } : { status: 'not-set-up', reason: 'there is no source file to follow yet' };
  if (i.sourceProblem) return { status: 'not-available', reason: i.sourceProblem };
  if (t.how === 'native') {
    const name = i.source.split('/').pop() ?? '';
    return name === 'CLAUDE.md' && !i.source.startsWith('.claude/') || name === 'AGENTS.md'
      ? { status: 'in-sync' }
      : { status: 'not-available', reason: `it reads CLAUDE.md and AGENTS.md in the project folder, not ${i.source}` };
  }
  const p = i.plan;
  if (!p) return { status: 'not-available', reason: 'nothing to check' };
  if (p.action === 'blocked') return { status: 'not-available', reason: p.reason ?? 'blocked' };
  if (p.action === 'unchanged') return { status: 'in-sync' };
  if (p.action === 'update') return { status: 'out-of-date' };
  return { status: 'not-set-up' };
}

export const targetFor = (cli: SharedCli, scope: SharedScope): SharedTarget => S.targets[cli][scope];
