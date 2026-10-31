import { SYNC_CHECK } from './config-sync-check.js';

/*
 * IDX-520: the pure rules of the Sync check. Input is already-read facts (a parsed git log); nothing here runs git, touches a
 * file or the network, so every rule is a plain function of its input and is tested without a repository.
 */

export interface SyncCommit { sha: string; at: number; subject: string; files: string[] }

/** Record and field separators of the `git log` format the host asks for (`gitLogArgs`). */
const RS = '\u001e';
const FS = '\u001f';

/** The arguments (after `git -C <dir>`) that list the merged work of `ref` for the check. First parent only: merged work, not the branch commits. */
export function gitLogArgs(ref: string, sinceMs: number): string[] {
  return ['log', ref, '--first-parent', `--since=${new Date(sinceMs).toISOString()}`, `--max-count=${SYNC_CHECK.maxCommits}`, '--name-only', `--format=${RS}%H${FS}%ct${FS}%s`];
}

/** Parses the output of `gitLogArgs`. A record that does not have the shape is dropped (never guessed). */
export function parseGitLog(out: string): SyncCommit[] {
  const commits: SyncCommit[] = [];
  for (const rec of out.split(RS)) {
    if (rec.trim() === '') continue;
    const nl = rec.indexOf('\n');
    const head = (nl < 0 ? rec : rec.slice(0, nl)).split(FS);
    if (head.length < 3) continue;
    const [sha, ct, ...subject] = head;
    const at = Number(ct) * 1000;
    if (!sha || !/^[0-9a-f]{7,64}$/i.test(sha) || !Number.isFinite(at)) continue;
    const files = nl < 0 ? [] : rec.slice(nl + 1).split('\n').map((f) => f.trim()).filter(Boolean);
    commits.push({ sha, at, subject: subject.join(FS), files });
  }
  return commits;
}

/** Every ticket key in a text, in order, once each. */
export function keysIn(text: string): string[] {
  return [...new Set(text.match(new RegExp(SYNC_CHECK.keyInText.source, 'g')) ?? [])];
}

/** The pull request number a squash or merge subject names, or null. */
export function prNumberOf(subject: string): number | null {
  const m = SYNC_CHECK.prNumber.exec(subject);
  const n = m ? Number(m[1] ?? m[2]) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** `https://github.com/owner/repo` for a GitHub remote (https or ssh form), else null. Credentials in the URL are never kept. */
export function githubBase(remote: string | null | undefined): string | null {
  const r = (remote ?? '').trim();
  const m = /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(r);
  return m ? `https://github.com/${m[1]}/${m[2]}` : null;
}

const isBehaviour = (f: string): boolean => SYNC_CHECK.behaviourRoots.some((r) => f.startsWith(r)) && !SYNC_CHECK.nonBehaviour.some((re) => re.test(f));
const isDocs = (f: string): boolean => SYNC_CHECK.docsPrefixes.some((p) => f.startsWith(p)) || SYNC_CHECK.docsFiles.includes(f);

/** Rule `commit-no-key`: merged work whose subject names no ticket. */
export function lacksKey(c: SyncCommit): boolean {
  if (SYNC_CHECK.keyExempt.some((re) => re.test(c.subject))) return false;
  return keysIn(c.subject).length === 0;
}

/** Rule `docs-missing`: how many behaviour files the commit changed when it touched no docs (0 = the rule does not fire). */
export function undocumentedCode(c: SyncCommit): number {
  if (SYNC_CHECK.docsExemptType.test(c.subject) || SYNC_CHECK.keyExempt.some((re) => re.test(c.subject))) return 0;
  if (c.files.some(isDocs)) return 0;
  return c.files.filter(isBehaviour).length;
}

/** Rule `chat-no-pr`: a chat is flagged when it has a ticket key, changed files, is quiet, and no pull request link is in it. */
export function chatMissesPr(c: { ticketKey: string | null; filesChanged: number; hasPr: boolean; working: boolean; lastActivityAt: number }, now: number): boolean {
  if (!c.ticketKey || c.hasPr || c.working || c.filesChanged <= 0) return false;
  return now - c.lastActivityAt >= SYNC_CHECK.chatQuietMs;
}

/** The distinct ticket keys of merged work, newest first (the Jira lookups read this many, capped by the caller). */
export function mergedKeys(commits: readonly SyncCommit[]): Array<{ key: string; commit: SyncCommit }> {
  const seen = new Map<string, SyncCommit>();
  for (const c of [...commits].sort((a, b) => b.at - a.at)) for (const k of keysIn(c.subject)) if (!seen.has(k)) seen.set(k, c);
  return [...seen].map(([key, commit]) => ({ key, commit }));
}
