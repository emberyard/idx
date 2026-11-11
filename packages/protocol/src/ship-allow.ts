import { REVIEW, SHIP_ALLOW } from './config-review.js';

/**
 * IDX-1166 (wave 5): the closed list of git and `gh` commands IDX itself runs for review and ship (spec section 7), as a pure matcher over
 * the data in `SHIP_ALLOW`. The host wraps it as `assertShipGitAllowed` / `assertShipGhAllowed` and runs NOTHING that did not pass.
 *
 * Closed means: a command is allowed only when its whole argument list has exactly one of the listed shapes. Everything else is refused
 * (force-push in any spelling, a push to a protected branch, history rewriting, `gh auth`, anything that could sign in or change
 * credentials). The refusal code only names the reason; it never decides. No I/O, browser-safe.
 */

export type ShipRefusal = 'not-listed' | 'force-push' | 'protected-branch' | 'history-rewrite' | 'credentials' | 'bad-argument' | 'needs-context';
export type ShipCheck = { ok: true } | { ok: false; code: ShipRefusal; reason: string };

/** What only the host knows. Absent means "no": the writes that need it are refused. */
export interface ShipGitContext {
  /** The remote's default branch (`git symbolic-ref --short refs/remotes/origin/HEAD`, without `origin/`): protected like `REVIEW.protectedBranches`. */
  defaultBranch?: string | null;
  /** `branch -m` only while the branch is not pushed. */
  unpushed?: boolean;
  /** `reset --soft HEAD~1` only from `undoCommit`, after the sha check. */
  undoCommit?: boolean;
  /** `switch <branch>` only to go back to the branch the owner was on after `switch -c` was made and the commit then failed (a hook stopped it). */
  switchBack?: boolean;
}

const A = SHIP_ALLOW;
const ok: ShipCheck = { ok: true };
const no = (code: ShipRefusal, reason: string): ShipCheck => ({ ok: false, code, reason });

/** True when `branch` is protected: Bypass's own list, `dev`, `release/*` (a trailing `/*` matches anything below it) or the remote's default branch. */
export function isProtectedBranch(branch: string, defaultBranch?: string | null): boolean {
  // Case-insensitive on purpose: a remote on a case-insensitive file system treats `Main` and `main` as one branch.
  const name = branch.replace(/^refs\/heads\//, '').replace(/^origin\//, '').toLowerCase();
  if (defaultBranch != null && defaultBranch !== '' && name === defaultBranch.toLowerCase()) return true;
  return REVIEW.protectedBranches.some((p) => (p.endsWith('/*') ? name.startsWith(p.slice(0, -1).toLowerCase()) : name === p.toLowerCase()));
}

const sane = (a: unknown): a is string => typeof a === 'string' && !/[\0\r\n]/.test(a);
const isBranchWord = (b: string): boolean => b.length <= A.git.branchMaxChars && A.git.branchPattern.test(b) && !b.includes('..') && !b.endsWith('/') && !b.endsWith('.') && !b.endsWith('.lock') && !b.includes('//') && !b.includes('/.') && b !== 'HEAD';
const isPathWord = (p: string): boolean => p !== '' && p !== '.' && !p.startsWith('/') && !p.startsWith(':') && !p.startsWith('-') && !/(^|\/)\.\.(\/|$)/.test(p) && !/^[A-Za-z]:[\\/]/.test(p);

/** Names the likely reason for a refusal so the card can say it plainly. Only used after the shape check failed; it never allows. */
function whyRefused(args: readonly string[]): ShipCheck {
  const verb = args[0] ?? '';
  const flags = args.slice(1);
  if (verb === 'push') {
    const forced = flags.some((f) => /^(--force(-with-lease|-if-includes)?(=.*)?|-[A-Za-z]*f[A-Za-z]*|\+.*|--delete|-d|--mirror|--tags|--prune)$/.test(f) && !/^-u$/.test(f));
    if (forced || flags.some((f) => f.startsWith('+') || f.includes(':+'))) return no('force-push', 'Force-push, deleting a remote branch, mirroring and pushing tags are never offered.');
    return no('not-listed', 'Only "git push -u origin <branch>" is allowed.');
  }
  if (A.gitHistoryVerbs.includes(verb) || (verb === 'reset') || (verb === 'commit' && flags.some((f) => /^--(amend|fixup|squash)/.test(f)))) {
    return no('history-rewrite', 'IDX never rewrites history.');
  }
  if (A.gitCredentialVerbs.includes(verb)) return no('credentials', 'IDX never changes git settings, remotes or credentials.');
  return no('not-listed', `"git ${verb}" is not one of the commands IDX runs.`);
}

/**
 * Whether IDX may run `git <args>` (args start at the sub-command: no `-c`, `-C`, `--git-dir` or other global option, which are refused).
 * `ctx` carries what only the host knows (the remote's default branch, unpushed, the undo-commit path).
 */
export function checkShipGit(args: readonly string[], ctx: ShipGitContext = {}): ShipCheck {
  if (!Array.isArray(args) || args.length === 0 || !args.every(sane)) return no('bad-argument', 'Empty or malformed git arguments.');
  const verb = args[0]!;
  if (verb.startsWith('-')) return no('not-listed', 'Global git options are not allowed.');
  const rest = args.slice(1);

  // Read-only verbs. Flags that write a file, run a configured program or read outside the repository are refused.
  if (A.git.read.includes(verb)) {
    const bad = rest.find((f) => A.git.readRefused.some((r) => f === r || f.startsWith(`${r}=`)) || /^-O.+/.test(f));
    if (bad !== undefined) return no('not-listed', `"${bad}" is not allowed on a read.`);
    return ok;
  }
  if (verb === 'symbolic-ref') {
    const names = rest.filter((f) => !f.startsWith('-'));
    const flags = rest.filter((f) => f.startsWith('-'));
    // One name to read, never a second argument (that would WRITE the ref) and never --delete or -m.
    if (names.length === 1 && flags.every((f) => A.git.symbolicRefFlags.includes(f))) return ok;
    return no('not-listed', 'Only reading a ref with "git symbolic-ref [--short] <name>" is allowed.');
  }
  if (verb === 'remote') {
    if (rest.length === 2 && rest[0] === 'get-url' && isBranchWord(rest[1]!)) return ok;
    return no('credentials', 'Only "git remote get-url <name>" is allowed.');
  }
  if (verb === 'apply') {
    const flags = rest.filter((f) => f.startsWith('-') && f !== '-');
    const files = rest.filter((f) => !f.startsWith('-') || f === '-');
    if (flags.every((f) => A.git.applyFlags.includes(f)) && files.length === 1 && files[0] === '-') return ok;
    return no('not-listed', 'Only "git apply [--check] [-R] -" onto the working tree is allowed (never --cached or --index).');
  }

  // Writes: one exact shape each.
  if (verb === 'add') {
    const paths = rest.slice(1);
    if (rest[0] === '--' && paths.length > 0 && paths.every(isPathWord)) return ok;
    return no('not-listed', 'Only "git add -- <paths>" with named files is allowed.');
  }
  if (verb === 'commit') {
    const paths = rest.slice(4);
    if (rest[0] === '-F' && rest[1] === '-' && rest[2] === '--only' && rest[3] === '--' && paths.length > 0 && paths.every(isPathWord)) return ok;
    if (rest.some((f) => /^--(amend|fixup|squash|no-verify)/.test(f) || f === '-n')) return no('history-rewrite', 'IDX never amends and never skips hooks.');
    return no('not-listed', 'Only "git commit -F - --only -- <paths>" is allowed (never -a, --amend or --no-verify).');
  }
  if (verb === 'switch') {
    if (rest.length === 2 && rest[0] === '-c' && isBranchWord(rest[1]!) && !isProtectedBranch(rest[1]!, ctx.defaultBranch)) return ok;
    if (rest.length === 1 && ctx.switchBack === true && isBranchWord(rest[0]!)) return ok;
    return no('not-listed', 'Only "git switch -c <new branch>" is allowed.');
  }
  // IDX-1166 lane C: the one way to read who a commit would be made as. Reads two settings; never writes (`--get` is the only flag) and never a credential.
  if (verb === 'config') {
    if (rest.length === 2 && rest[0] === '--get' && A.git.identityKeys.includes(rest[1]!)) return ok;
    return no('credentials', 'IDX never changes git settings; it only reads user.name and user.email.');
  }
  if (verb === 'branch') {
    const names = rest.slice(1);
    if (rest[0] === '-m' && (names.length === 1 || names.length === 2) && names.every(isBranchWord)) {
      if (ctx.unpushed !== true) return no('needs-context', 'A branch is renamed only before its first push.');
      if (names.some((n) => isProtectedBranch(n, ctx.defaultBranch))) return no('protected-branch', 'A protected branch is never renamed.');
      return ok;
    }
    return no('not-listed', 'Only "git branch -m" before the first push is allowed.');
  }
  if (verb === 'push') {
    if (rest.length === 3 && rest[0] === '-u' && rest[1] === 'origin' && isBranchWord(rest[2]!)) {
      if (isProtectedBranch(rest[2]!, ctx.defaultBranch)) return no('protected-branch', 'Pushing to a protected branch is never offered.');
      return ok;
    }
    return whyRefused(args);
  }
  if (verb === 'reset') {
    if (rest.length === 2 && rest[0] === '--soft' && rest[1] === 'HEAD~1') {
      if (ctx.undoCommit !== true) return no('needs-context', 'Only "Undo commit" may run this.');
      return ok;
    }
    return no('history-rewrite', 'IDX never resets history except "Undo commit" (reset --soft HEAD~1).');
  }
  return whyRefused(args);
}

const intWord = (s: string | undefined): boolean => s !== undefined && /^[0-9]{1,18}$/.test(s);
const fieldsOk = (s: string | undefined, allowed: readonly string[]): boolean => s !== undefined && s.split(',').every((f) => allowed.includes(f)) && s !== '';

/** Whether IDX may run `gh <args>` (args start at the sub-command). Never a sign-in, a config change, `gh api`, `--web` or `--dry-run`. */
export function checkShipGh(args: readonly string[]): ShipCheck {
  if (!Array.isArray(args) || args.length === 0 || !args.every(sane)) return no('bad-argument', 'Empty or malformed gh arguments.');
  const [a, b, ...rest] = args as [string, string | undefined, ...string[]];
  if (a.startsWith('-')) return no('not-listed', 'Global gh options are not allowed.');
  if (A.gh.credentialCommands.includes(a)) return no('credentials', 'IDX never signs in or changes gh settings.');
  if (a === 'repo' && b === 'view') return rest.length === 2 && rest[0] === '--json' && fieldsOk(rest[1], A.gh.repoViewFields) ? ok : no('not-listed', 'Only "gh repo view --json <fields>" is allowed.');
  if (a === 'pr' && (b === 'view' || b === 'checks')) {
    const tail = intWord(rest[0]) ? rest.slice(1) : rest;
    const fields = b === 'view' ? A.gh.prViewFields : A.gh.prChecksFields;
    return tail.length === 2 && tail[0] === '--json' && fieldsOk(tail[1], fields) ? ok : no('not-listed', `Only "gh pr ${b} [<number>] --json <fields>" is allowed.`);
  }
  if (a === 'pr' && b === 'create') return checkPrCreate(rest);
  if (a === 'run' && b === 'view') return rest.length === 2 && intWord(rest[0]) && rest[1] === '--log-failed' ? ok : no('not-listed', 'Only "gh run view <id> --log-failed" is allowed.');
  if (a === 'run' && b === 'rerun') return rest.length === 2 && intWord(rest[0]) && rest[1] === '--failed' ? ok : no('not-listed', 'Only "gh run rerun <id> --failed" is allowed.');
  return no('not-listed', `"gh ${a}${b !== undefined ? ` ${b}` : ''}" is not one of the commands IDX runs.`);
}

function checkPrCreate(rest: readonly string[]): ShipCheck {
  const seen = new Map<string, string | true>();
  for (let i = 0; i < rest.length; i += 1) {
    const f = rest[i]!;
    if (!A.gh.prCreateFlags.includes(f) || seen.has(f)) return no('not-listed', `"${f}" is not allowed on "gh pr create" (never --dry-run, --web or --fill).`);
    if (f === '--draft') { seen.set(f, true); continue; }
    const v = rest[i + 1];
    if (v === undefined) return no('bad-argument', `${f} needs a value.`);
    seen.set(f, v);
    i += 1;
  }
  const base = seen.get('--base');
  const head = seen.get('--head');
  const title = seen.get('--title');
  if (typeof base !== 'string' || !isBranchWord(base)) return no('bad-argument', 'A base branch is needed.');
  if (typeof head !== 'string' || !isBranchWord(head)) return no('bad-argument', 'A head branch is needed.');
  if (isProtectedBranch(head)) return no('protected-branch', 'A pull request is never opened from a protected branch.');
  if (typeof title !== 'string' || title.trim() === '') return no('bad-argument', 'A title is needed.');
  if (seen.get('--body-file') !== '-') return no('bad-argument', 'The body comes on stdin ("--body-file -").');
  return ok;
}

/** The throwing form the host calls before running anything. */
export class ShipNotAllowed extends Error {
  readonly code: ShipRefusal;
  constructor(tool: 'git' | 'gh', args: readonly string[], check: Extract<ShipCheck, { ok: false }>) {
    super(`${tool} ${args.join(' ').slice(0, 200)}: ${check.reason}`);
    this.name = 'ShipNotAllowed';
    this.code = check.code;
  }
}
export function assertShipGit(args: readonly string[], ctx?: ShipGitContext): void { const c = checkShipGit(args, ctx); if (!c.ok) throw new ShipNotAllowed('git', args, c); }
export function assertShipGh(args: readonly string[]): void { const c = checkShipGh(args); if (!c.ok) throw new ShipNotAllowed('gh', args, c); }
