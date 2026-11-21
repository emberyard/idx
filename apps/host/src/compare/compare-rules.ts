import type { Judgement } from '@idx/protocol/approvals';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';

const T = TRY_N_WAYS;

export interface DiffStat { files: number; added: number; removed: number; deleted: number; paths: string[] }

/** Parses `git diff --numstat` plus `--name-status` style lines: "added\tremoved\tpath" (binary files show "-"). */
export function parseNumstat(numstat: string, deletedPaths: readonly string[], untracked: readonly string[]): DiffStat {
  let added = 0; let removed = 0;
  const paths: string[] = [];
  for (const line of numstat.split('\n')) {
    const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line);
    if (!m) continue;
    if (m[1] !== '-') added += Number(m[1]);
    if (m[2] !== '-') removed += Number(m[2]);
    paths.push(m[3]!);
  }
  for (const p of untracked) if (p && !paths.includes(p)) paths.push(p);
  return { files: paths.length, added, removed, deleted: deletedPaths.filter(Boolean).length, paths };
}

const base = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

/** Risk notes by rules only: which paths and how big. Empty list = nothing unusual (the view then says so). */
export function riskNotes(d: DiffStat | null): string[] {
  if (!d) return [];
  const out: string[] = [];
  const first = (test: (p: string) => boolean): string | undefined => d.paths.find(test);
  const lock = first((p) => T.risk.lockfiles.includes(base(p)));
  if (lock) out.push(T.risk_copy.lockfile(lock));
  const man = first((p) => T.risk.manifests.includes(base(p)));
  if (man) out.push(T.risk_copy.manifest(man));
  const ci = first((p) => T.risk.ciPrefixes.some((c) => p.startsWith(c) || base(p).startsWith(c)));
  if (ci) out.push(T.risk_copy.ci(ci));
  const sec = first((p) => T.risk.secretNames.some((s) => base(p) === s || base(p).startsWith(`${s}.`)));
  if (sec) out.push(T.risk_copy.secret(sec));
  if (d.deleted > 0) out.push(T.risk_copy.deleted(d.deleted));
  if (d.added + d.removed >= T.risk.bigDiffLines) out.push(T.risk_copy.big(d.added + d.removed));
  if (d.files >= T.risk.manyFiles) out.push(T.risk_copy.many(d.files));
  return out;
}

const words = (s: string): string[] => s.toLowerCase().replace(/[`*_#>]/g, ' ').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);

/** Sentences of an answer, in order, plain-text, capped. Code fences are skipped. */
export function sentencesOf(answer: string): string[] {
  const text = answer.replace(/```[\s\S]*?```/g, ' ');
  const parts = text.split(/(?<=[.!?])\s+|\n+/).map((x) => x.replace(/^[-*\d.)\s]+/, '').trim()).filter((x) => words(x).length >= T.agreement.minWords);
  return parts.slice(0, T.agreement.maxSentences).map((x) => (x.length > T.agreement.maxSentenceChars ? `${x.slice(0, T.agreement.maxSentenceChars - 1)}…` : x));
}

/**
 * Agreement from word overlap only (no model): a sentence is shared when, in at least one other answer, a sentence has most of its words;
 * otherwise it is unique to its lane. Never picks a winner.
 */
export function compareAnswers(answers: ReadonlyArray<{ n: number; text: string | null }>): { agree: string[]; differ: Array<{ n: number; text: string }> } {
  const per = answers.filter((a) => a.text).map((a) => ({ n: a.n, sents: sentencesOf(a.text!) }));
  const agree: string[] = [];
  const differ: Array<{ n: number; text: string }> = [];
  const seen = new Set<string>();
  for (const a of per) {
    for (const s of a.sents) {
      const w = new Set(words(s));
      if (w.size === 0) continue;
      const shared = per.some((b) => b.n !== a.n && b.sents.some((t) => {
        const tw = new Set(words(t));
        let hit = 0;
        for (const x of w) if (tw.has(x)) hit++;
        return hit / w.size >= T.agreement.sharedRatio;
      }));
      if (shared) { const key = [...w].sort().join(' '); if (![...seen].some((k) => k === key)) { seen.add(key); agree.push(s); } }
      else differ.push({ n: a.n, text: s });
    }
  }
  return { agree, differ };
}

/** Lane n's port. */
export function portFor(n: number): number { return Math.min(T.port.max, T.port.base + n - 1); }

export function branchFor(runId: string, n: number): string { return `${T.branch.prefix}${runId.replace(/-/g, '').slice(0, T.branch.idChars)}-${n}`; }

/** The first sentence of an answer, or a short slice when it has no sentence yet. */
export function summaryOf(answer: string | null): string | null {
  if (!answer) return null;
  const first = sentencesOf(answer)[0];
  if (first) return first;
  const t = answer.replace(/\s+/g, ' ').trim();
  if (!t) return null;
  return t.length > T.agreement.maxSentenceChars ? `${t.slice(0, T.agreement.maxSentenceChars - 1)}…` : t;
}

export type PkgRunner = 'pnpm' | 'yarn' | 'bun' | 'npm';

/** Which runner a project folder uses, from the lockfile names present (pnpm, then yarn, then bun, else npm). */
export function runnerFromLocks(names: readonly string[]): PkgRunner {
  if (names.includes('pnpm-lock.yaml')) return 'pnpm';
  if (names.includes('yarn.lock')) return 'yarn';
  if (names.includes('bun.lock') || names.includes('bun.lockb')) return 'bun';
  return 'npm';
}

/**
 * Dev and test scripts from a package.json. Dev prefers `dev`, then `start`.
 * The npm placeholder that only says no test is specified is not a test command. Nothing here is started.
 */
export function commandsFromPackage(pkg: unknown, runner: PkgRunner): { dev: string | null; test: string | null } {
  const scripts = pkg && typeof pkg === 'object' && 'scripts' in pkg && (pkg as { scripts?: unknown }).scripts && typeof (pkg as { scripts?: unknown }).scripts === 'object'
    ? (pkg as { scripts: Record<string, unknown> }).scripts : {};
  const script = (name: string): string | null => { const v = scripts[name]; return typeof v === 'string' && v.trim() ? v : null; };
  const devName = script('dev') ? 'dev' : script('start') ? 'start' : null;
  const testRaw = script('test');
  return {
    dev: devName ? `${runner} run ${devName}` : null,
    test: testRaw && !/no test specified/i.test(testRaw) ? `${runner} run test` : null,
  };
}

/** The lane chat's title is the task. The run number stays off it, so a renamed chat still is not a sidebar row. */
export function laneTitle(_n: number, _total: number, task: string): string {
  const one = task.replace(/\s+/g, ' ').trim();
  return one.length > T.titleTaskChars ? `${one.slice(0, T.titleTaskChars - 1)}…` : one;
}

const readOnlyRule = (ruleId: string): boolean => ruleId.startsWith('read.') || ruleId === 'mcp.read' || ruleId === 'agent.internal';

/**
 * What an answers-only run does with one judged call.
 * A read the app rates safe is allowed. A question, or a read that is not safe, is left to the chat's own mode.
 * A write, or anything that might write, is refused. No judgement is a refusal.
 */
export function answersOnlyCall(j: Judgement | null): 'allow' | 'refuse' | 'ask' {
  if (!j) return 'refuse';
  const readOnly = readOnlyRule(j.ruleId);
  if (j.level === 'safe' && readOnly) return 'allow';
  if (j.ruleId === 'content.needs-you' || (readOnly && j.level !== 'safe')) return 'ask';
  return 'refuse';
}

/** `allow` and `refuse` are answered here. `ask` falls through to the chat's own permission mode. */
export function answersOnlyAction(call: 'allow' | 'refuse' | 'ask'): 'allow' | 'deny' | 'next' {
  if (call === 'allow') return 'allow';
  if (call === 'refuse') return 'deny';
  return 'next';
}
