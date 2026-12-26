import { z } from 'zod';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { APPROVAL_FLOW, SERIOUS_APPROVAL } from '../src/config-approval-card.js';
import { BYPASS_HELD } from '../src/config-bypass.js';
import { COMPAT_CONTRACT, PHONE_COMPAT, compareVersions, isReleasedVersion, legacyFeatures } from '../src/config-compat.js';
import { REVIEW, shipDecision, type ShipActionId } from '../src/config-review.js';
import { PERMISSION_MODE_IDS, PHONE_REMOTE, SNAPSHOTS, TRUST_LEVELS } from '../src/config.js';
import { secretNameOf, secretScan } from '../src/secret-scan.js';
import { assertShipGh, assertShipGit, checkShipGh, checkShipGit, isProtectedBranch, ShipNotAllowed } from '../src/ship-allow.js';
import { decodeLenient } from '../src/rpc/index.js';
import { validateLenient, type ProtocolSnapshot } from '../src/compat-snapshot.js';
import { FileDiff, FilesChangedPart, Message, Part } from '../src/schemas/entities.js';
import { events, SessionEvent } from '../src/schemas/events.js';
import { methods } from '../src/schemas/methods.js';
import { PrCheck } from '../src/schemas/jira-links.js';

// =================================================================================================================================
// Section 7 of the wave 5 spec, copied here row by row. If the table in `config-review.ts` and this copy ever disagree, one is wrong.
// =================================================================================================================================
const SPEC_TABLE: readonly { id: ShipActionId; action: string; risk: string; asks: string; shows: string; undo: string; never: string }[] = [
  { id: 'accept', action: 'Accept / unaccept', risk: 'none', asks: 'no', shows: 'n/a', undo: 'toggle', never: 'touch git or files' },
  { id: 'revert-hunk', action: 'Undo hunk', risk: 'Low', asks: 'no (press = done)', shows: 'toast with the file and change number', undo: '"Undo the undo" (host restores the bytes it replaced, only while the file still equals what the revert wrote)', never: 'write when the region changed since; revert while Whitespace is hidden' },
  { id: 'revert-file', action: 'Undo file', risk: 'Low', asks: 'no', shows: 'toast', undo: 'same', never: 'delete a file the reply did not create; touch files outside the chat\'s folder (`relativeIn`)' },
  { id: 'revert-untracked', action: 'Undo untracked file (Since last commit)', risk: 'Medium', asks: 'yes', shows: 'path + "This file is not in git; it will be deleted"', undo: 'snapshot before (`snapshotBefore \'before-revert\'`) + Undo the undo', never: 'delete without the pre-revert snapshot succeeding' },
  { id: 'undo-turn', action: 'Undo this turn', risk: 'Medium', asks: 'yes', shows: 'per-file plan (existing `SnapshotRestore` preview)', undo: '"Undo the undo" (existing)', never: 'run while the chat works (`SNAPSHOTS.copy.working`)' },
  { id: 'create-branch', action: 'Create branch', risk: 'Low', asks: 'no (part of the commit sheet)', shows: 'branch name in the sheet', undo: '`git branch -m` back before push; the branch itself stays', never: 'switch branches in a folder where another chat is working' },
  { id: 'commit', action: 'Commit', risk: 'Low (Medium on a protected branch)', asks: 'sheet is the review; Medium confirms again', shows: 'files, message, branch', undo: '"Undo commit" (`git reset --soft HEAD~1`, only while HEAD is that sha and it is not pushed)', never: 'commit unticked files; use `-a`, `--amend`, `--no-verify`; commit a secret finding without the High hold' },
  { id: 'push', action: 'Push', risk: 'Medium (inside Push and open PR)', asks: 'yes', shows: 'remote URL, repo + visibility, exact command, commit list', undo: 'none from IDX (say so: "Pushes cannot be undone from IDX")', never: '`--force`, `--force-with-lease`, `+refspec`, `--delete`, `--mirror`, `--tags`; push to a protected branch' },
  { id: 'open-pr', action: 'Open PR', risk: 'Medium; High if the repo is public', asks: 'yes', shows: 'title, body, base, head, draft, repo, exact command', undo: '"Close PR" link in the toast opens the PR in the browser (IDX does not close it)', never: 'sign in; use `--dry-run` (it may push); open without the owner\'s press' },
  { id: 'rerun-checks', action: 'Re-run failed checks', risk: 'Medium (spends CI minutes)', asks: 'yes', shows: '`gh run rerun <id> --failed` + "uses GitHub Actions minutes"', undo: 'none', never: 're-run on a timer' },
  { id: 'send-failure', action: 'Send failure to agent', risk: 'Low (Medium from the 3rd)', asks: '3rd+', shows: 'the report text (fold)', undo: 'the message can be withdrawn while queued (existing)', never: 'send without a press; let the agent push during the fix reply without the owner\'s Allow' },
  { id: 'send-comments', action: 'Send review comments', risk: 'Low', asks: 'no', shows: 'the pending list is the review', undo: 'withdraw while queued (existing)', never: 'send drafts on their own' },
];

describe('IDX-1166 safety table (spec section 7)', () => {
  it('matches the spec table row by row, in order', () => {
    const rows = REVIEW.safetyOrder.filter((id) => id !== 'agent-push-held');
    expect(rows).toEqual(SPEC_TABLE.map((r) => r.id));
    for (const s of SPEC_TABLE) {
      const r = REVIEW.safety[s.id];
      expect({ id: s.id, action: r.action, risk: r.riskText, asks: r.asksText, shows: r.confirmationShows, undo: r.undo, never: r.mustNever }).toEqual({ id: s.id, action: s.action, risk: s.risk, asks: s.asks, shows: s.shows, undo: s.undo, never: s.never });
    }
    expect(Object.keys(REVIEW.safety).sort()).toEqual([...REVIEW.safetyOrder].sort());
  });

  it('the structured level of each row agrees with the spec words', () => {
    for (const s of SPEC_TABLE) {
      const first = s.risk.split(/[ ;(]/)[0]!.toLowerCase();
      expect(REVIEW.safety[s.id].risk, s.id).toBe(first);
    }
  });

  it('the base decision of every action: level, ask, hold', () => {
    const base = (id: ShipActionId, ctx = {}): string => { const d = shipDecision(id, ctx); return `${d.risk}|${d.asks ? 'ask' : 'no-ask'}|${d.hold ? 'hold' : 'no-hold'}`; };
    expect(base('accept')).toBe('none|no-ask|no-hold');
    expect(base('revert-hunk')).toBe('low|no-ask|no-hold');
    expect(base('revert-file')).toBe('low|no-ask|no-hold');
    expect(base('revert-untracked')).toBe('medium|ask|no-hold');
    expect(base('undo-turn')).toBe('medium|ask|no-hold');
    expect(base('create-branch')).toBe('low|no-ask|no-hold');
    expect(base('commit')).toBe('low|no-ask|no-hold');
    expect(base('commit', { 'protected-branch': true })).toBe('medium|ask|no-hold');
    expect(base('commit', { 'secret-finding': true })).toBe('high|ask|hold');
    expect(base('commit', { 'protected-branch': true, 'secret-finding': true })).toBe('high|ask|hold');
    expect(base('push')).toBe('medium|ask|no-hold');
    expect(base('open-pr')).toBe('medium|ask|no-hold');
    expect(base('open-pr', { 'public-repo': true })).toBe('high|ask|hold');
    expect(base('rerun-checks')).toBe('medium|ask|no-hold');
    expect(base('send-failure', { sendNumber: 1 })).toBe('low|no-ask|no-hold');
    expect(base('send-failure', { sendNumber: 2 })).toBe('low|no-ask|no-hold');
    expect(base('send-failure', { sendNumber: 3 })).toBe('medium|ask|no-hold');
    expect(base('send-failure', { sendNumber: 4 })).toBe('medium|ask|no-hold');
    expect(base('send-comments')).toBe('low|no-ask|no-hold');
    expect(base('agent-push-held')).toBe('high|ask|hold');
  });

  it('a flag that does not apply to an action raises nothing, and a false flag raises nothing', () => {
    expect(shipDecision('push', { 'public-repo': true, 'secret-finding': true }).risk).toBe('medium');
    expect(shipDecision('commit', { 'protected-branch': false }).risk).toBe('low');
    expect(shipDecision('accept', { 'secret-finding': true }).risk).toBe('none');
  });

  it('uses the approval card\'s own risk words, and the same hold', () => {
    expect(shipDecision('push').word).toBe(APPROVAL_FLOW.copy.risk.medium);
    expect(shipDecision('commit', { 'secret-finding': true }).word).toBe('High risk');
    expect(shipDecision('commit').word).toBe('Low risk');
    expect(shipDecision('accept').word).toBe('');
    expect(REVIEW.holdMs).toBe(1200);
    expect(REVIEW.holdMs).toBe(SERIOUS_APPROVAL.holdMs);
  });

  it('Run without asking changes none of it: no mode is an input, and the agent\'s own push is held in every mode during a fix reply', () => {
    expect(REVIEW.bypassChangesOwnerActions).toBe(false);
    expect(REVIEW.shipHold).toEqual({ git: ['push'], gh: ['pr create', 'pr edit', 'pr merge', 'pr ready'], category: 'always-ask', level: 'serious' });
    expect(REVIEW.shipHoldReason).toBe('You asked to review fixes before they are pushed');
    expect(REVIEW.safety['agent-push-held'].riskText).toContain('Run without asking');
    expect(REVIEW.askFromSend).toBe(3);
  });
});

describe('IDX-1166 nothing existing changed', () => {
  it('permission modes, Run without asking\'s held list and trust settings keep their values', () => {
    expect(PERMISSION_MODE_IDS).toEqual(['ask', 'accept-edits', 'plan', 'auto', 'dont-ask', 'bypass']);
    expect(PHONE_REMOTE.modes).toEqual(['ask', 'accept-edits', 'plan', 'bypass']);
    expect(BYPASS_HELD.defaultHeld).toEqual([]);
    expect(BYPASS_HELD.protectedBranches).toEqual(['main', 'master', 'trunk', 'develop', 'production', 'prod', 'HEAD']);
    expect(BYPASS_HELD.rowOrder).toEqual(['publish', 'secret', 'force-push', 'delete-outside', 'spend', 'remote-delete', 'system', 'guardrail', 'write-outside', 'pipe-to-shell', 'download', 'app-data']); // IDX-1406
    expect(Object.keys(BYPASS_HELD.categories)).toEqual(['publish', 'spend', 'secret', 'force-push', 'delete-outside', 'remote-delete', 'write-outside', 'system', 'guardrail', 'pipe-to-shell', 'download', 'app-data', 'always-ask']); // IDX-1406: app data became an opt-in kind
    expect(BYPASS_HELD.allowedExamples).toContain('pushing a feature branch (also with --force), gh pr create / merge / comment');
    expect(Object.entries(TRUST_LEVELS).map(([k, v]) => [k, v.mode])).toEqual([['careful', 'ask'], ['balanced', 'accept-edits'], ['full', 'bypass']]);
    expect(SNAPSHOTS.defaultExcludes).toContain('!.env.example');
    expect(APPROVAL_FLOW.undoMs).toBe(5000);
    expect(APPROVAL_FLOW.copy.risk).toMatchObject({ low: 'Low risk', medium: 'Medium risk', high: 'High risk' });
  });

  it('the protected-branch list is Run without asking\'s own plus dev and release/*', () => {
    expect(REVIEW.protectedBranches).toEqual([...BYPASS_HELD.protectedBranches, 'dev', 'release/*']);
  });
});

// =================================================================================================================================
// The closed allow-list
// =================================================================================================================================
const refused = (args: string[], ctx?: Parameters<typeof checkShipGit>[1]): string => { const c = checkShipGit(args, ctx); return c.ok ? 'ALLOWED' : c.code; };

describe('IDX-1166 git allow-list is closed', () => {
  it('permits exactly the listed shapes', () => {
    for (const a of [
      ['status', '--porcelain=v1', '-z'], ['diff', 'HEAD', '--', 'a.ts'], ['log', '--oneline', 'main..HEAD'], ['show', 'abc1234'], ['rev-parse', '--show-toplevel'],
      ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], ['ls-files', '--others'], ['check-attr', 'linguist-generated', '--', 'a.ts'], ['remote', 'get-url', 'origin'],
      ['merge-base', 'HEAD', 'origin/dev'], ['apply', '--check', '-R', '-'], ['apply', '-R', '-'], ['add', '--', 'src/a.ts', 'notes/[id].md'],
      ['commit', '-F', '-', '--only', '--', 'src/a.ts'], ['switch', '-c', 'feat/IDX-12-sort-helper'], ['push', '-u', 'origin', 'feat/IDX-12-sort-helper'],
    ]) expect(checkShipGit(a), a.join(' ')).toEqual({ ok: true });
    expect(checkShipGit(['branch', '-m', 'feat/new-name'], { unpushed: true })).toEqual({ ok: true });
    expect(checkShipGit(['branch', '-m', 'idx/abc123', 'feat/new-name'], { unpushed: true })).toEqual({ ok: true });
    expect(checkShipGit(['reset', '--soft', 'HEAD~1'], { undoCommit: true })).toEqual({ ok: true });
  });

  it('refuses force-push in every spelling', () => {
    for (const a of [
      ['push', '--force', 'origin', 'feat/x'], ['push', '-f', 'origin', 'feat/x'], ['push', '--force-with-lease', 'origin', 'feat/x'], ['push', '--force-with-lease=feat/x:abc', 'origin', 'feat/x'],
      ['push', '--force-if-includes', 'origin', 'feat/x'], ['push', '-u', 'origin', '+feat/x'], ['push', '-u', 'origin', '+feat/x:feat/x'], ['push', 'origin', '+feat/x'], ['push', '-fu', 'origin', 'feat/x'],
      ['push', '-u', '--force', 'origin', 'feat/x'], ['push', '-u', 'origin', 'feat/x', '--force'], ['push', '-u', 'origin', 'feat/x', '-f'], ['push', '-u', 'origin', 'feat/x:+refs/heads/main'], ['push', '-u', 'origin', 'feat/x', '+main'],
    ]) expect(refused(a), a.join(' ')).toBe('force-push');
  });

  it('refuses delete, mirror, tags, other remotes and refspecs on a push', () => {
    for (const a of [
      ['push', '--delete', 'origin', 'feat/x'], ['push', '-d', 'origin', 'feat/x'], ['push', '--mirror', 'origin'], ['push', '--tags', 'origin'], ['push', '--all', 'origin'],
      ['push', '-u', 'upstream', 'feat/x'], ['push', '-u', 'https://example.com/r.git', 'feat/x'], ['push', '-u', 'origin', 'feat/x:main'], ['push', '-u', 'origin', ':feat/x'], ['push', 'origin', 'feat/x'], ['push'],
      ['push', '-u', 'origin', '--no-verify'], ['push', '-u', 'origin', 'HEAD'], ['push', '-u', 'origin', '--feat'],
    ]) expect(refused(a), a.join(' ')).not.toBe('ALLOWED');
  });

  it('refuses a push to any protected branch, in any spelling', () => {
    for (const b of ['main', 'master', 'trunk', 'develop', 'production', 'prod', 'dev', 'release/1.0', 'release/x/y', 'Main', 'DEV', 'refs/heads/main', 'origin/main']) {
      expect(refused(['push', '-u', 'origin', b]), b).toBe('protected-branch');
    }
    expect(refused(['push', '-u', 'origin', 'trunk-fix'])).toBe('ALLOWED');
    expect(refused(['push', '-u', 'origin', 'release-notes'])).toBe('ALLOWED');
    // The remote's own default branch is protected whatever it is called.
    expect(refused(['push', '-u', 'origin', 'stable'], { defaultBranch: 'stable' })).toBe('protected-branch');
    expect(refused(['push', '-u', 'origin', 'stable'])).toBe('ALLOWED');
    expect(isProtectedBranch('idx/abc123def456')).toBe(false);
  });

  it('refuses creating or renaming a branch onto a protected name', () => {
    expect(refused(['switch', '-c', 'main'])).not.toBe('ALLOWED');
    expect(refused(['branch', '-m', 'idx/abc', 'main'], { unpushed: true })).toBe('protected-branch');
  });

  it('refuses history rewriting', () => {
    for (const a of [
      ['commit', '--amend', '-F', '-', '--only', '--', 'a.ts'], ['commit', '--amend'], ['commit', '--fixup', 'abc123'], ['reset', '--hard', 'HEAD~1'], ['reset', '--hard'], ['reset', '--soft', 'HEAD~2'],
      ['reset', 'HEAD~1'], ['rebase', '-i', 'main'], ['rebase', 'main'], ['filter-branch', '--all'], ['filter-repo'], ['replace', 'a', 'b'], ['reflog', 'expire', '--all'], ['update-ref', '-d', 'refs/heads/x'],
      ['cherry-pick', 'abc'], ['revert', 'abc'], ['merge', 'main'], ['pull'], ['fetch'], ['clean', '-fd'], ['checkout', '--', '.'], ['restore', '.'], ['stash'], ['tag', '-d', 'v1'], ['gc', '--prune=now'],
    ]) expect(refused(a), a.join(' ')).toBe('history-rewrite');
  });

  it('the one reset it knows runs only from the undo-commit path', () => {
    expect(refused(['reset', '--soft', 'HEAD~1'])).toBe('needs-context');
    expect(refused(['reset', '--soft', 'HEAD~1'], { undoCommit: false })).toBe('needs-context');
  });

  it('refuses anything that changes git settings, remotes or credentials', () => {
    for (const a of [['config', 'user.email', 'x@y.z'], ['config', '--global', 'credential.helper', 'store'], ['credential', 'fill'], ['remote', 'add', 'evil', 'https://x/y.git'], ['remote', 'set-url', 'origin', 'https://x/y'], ['remote', '-v'], ['remote', 'get-url', '--all', 'origin'], ['remote', 'remove', 'origin'], ['submodule', 'update']]) {
      expect(['credentials', 'not-listed'], a.join(' ')).toContain(refused(a));
    }
  });

  it('refuses commit shapes that are not the exact one: -a, --no-verify, no --only, no paths, a message from -m, bare .', () => {
    for (const a of [
      ['commit', '-a', '-F', '-', '--only', '--', 'a.ts'], ['commit', '-F', '-', '--only', '--', ], ['commit', '-F', '-', '--', 'a.ts'], ['commit', '-m', 'x', '--only', '--', 'a.ts'], ['commit', '-F', '-', '--no-verify', '--only', '--', 'a.ts'],
      ['commit', '-n', '-F', '-', '--only', '--', 'a.ts'], ['commit', '-F', '-', '--only', '--', '.'], ['commit', '-F', '-', '--only', '--', '../outside.txt'], ['commit', '-F', '-', '--only', '--', '/etc/passwd'], ['commit', '-F', '/etc/passwd', '--only', '--', 'a.ts'],
      ['commit', '--all', '-F', '-', '--only', '--', 'a.ts'], ['commit'],
    ]) expect(refused(a), a.join(' ')).not.toBe('ALLOWED');
  });

  it('refuses add shapes that sweep: -A, ., a glob magic, outside paths, no --', () => {
    for (const a of [['add', '-A'], ['add', '.'], ['add', '--', '.'], ['add', '--', ''], ['add', '--', '../x'], ['add', '--', '/abs/x'], ['add', '--', ':(top)x'], ['add', '--all'], ['add', '-u'], ['add', 'a.ts'], ['add', '--', 'a/../../b'], ['add', '--force', '--', 'a.ts']]) {
      expect(refused(a), a.join(' ')).not.toBe('ALLOWED');
    }
  });

  it('refuses apply onto the index, with a patch path, or with anything beyond the listed flags', () => {
    for (const a of [['apply', '--cached', '-'], ['apply', '--index', '-'], ['apply', '-3', '-'], ['apply', '--3way', '-'], ['apply', '-R', '/tmp/p.patch'], ['apply', '--directory=x', '-'], ['apply', '--check'], ['apply'], ['apply', '--stat', '-'], ['apply', '--reject', '-']]) {
      expect(refused(a), a.join(' ')).not.toBe('ALLOWED');
    }
  });

  it('refuses reads that write a file, run a program or read outside the repository, and global options', () => {
    for (const a of [['diff', '--output=/tmp/x'], ['log', '--output', '/tmp/x'], ['diff', '--ext-diff'], ['diff', '--no-index', '/etc/passwd', 'a'], ['show', '--open-files-in-pager'], ['diff', '-Oorder.txt'], ['-c', 'core.pager=sh', 'status'], ['-C', '/x', 'status'], ['--git-dir=/x', 'status'], ['--exec-path=/x', 'status']]) {
      expect(refused(a), a.join(' ')).not.toBe('ALLOWED');
    }
  });

  it('refuses symbolic-ref that would write or delete', () => {
    for (const a of [['symbolic-ref', 'HEAD', 'refs/heads/x'], ['symbolic-ref', '-d', 'HEAD'], ['symbolic-ref', '--delete', 'HEAD'], ['symbolic-ref', '-m', 'r', 'HEAD', 'refs/heads/x'], ['symbolic-ref']]) {
      expect(refused(a), a.join(' ')).not.toBe('ALLOWED');
    }
  });

  it('a branch rename needs "unpushed" and a clean name; a name cannot be a flag, a path trick or a refspec', () => {
    expect(refused(['branch', '-m', 'feat/x'])).toBe('needs-context');
    expect(refused(['branch', '-D', 'feat/x'], { unpushed: true })).not.toBe('ALLOWED');
    expect(refused(['branch', '-m', '--force', 'x'], { unpushed: true })).not.toBe('ALLOWED');
    for (const n of ['-x', '+x', 'a..b', 'a b', 'a:b', 'x/', 'a//b', '.hidden', 'x.lock', 'HEAD', '', 'a\nb', 'a\0b']) expect(refused(['switch', '-c', n]), JSON.stringify(n)).not.toBe('ALLOWED');
  });

  it('refuses empty, non-string and control-character arguments and every verb not listed', () => {
    expect(refused([])).toBe('bad-argument');
    expect(refused(['status', 'a\nb'])).toBe('bad-argument');
    for (const v of ['gc', 'fsck', 'daemon', 'bisect', 'worktree', 'notes', 'am', 'format-patch', 'archive', 'bundle', 'clone', 'init', 'rm', 'mv', 'maintenance', 'prune', 'config']) expect(refused([v]), v).not.toBe('ALLOWED');
  });

  it('the throwing form carries the code and never prints more than a short command', () => {
    expect(() => assertShipGit(['push', '--force'])).toThrow(ShipNotAllowed);
    try { assertShipGit(['push', '-f', 'origin', 'x'.repeat(500)]); } catch (e) { expect((e as ShipNotAllowed).code).toBe('force-push'); expect((e as Error).message.length).toBeLessThan(400); }
    expect(() => assertShipGit(['status'])).not.toThrow();
  });

  it('the environment of every git command is data and disables prompts, pagers and pathspec magic', () => {
    expect(REVIEW.allow.git.env).toEqual({ GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', LC_ALL: 'C', GIT_LITERAL_PATHSPECS: '1' });
  });
});

describe('IDX-1166 gh allow-list is closed', () => {
  const g = (...a: string[]): string => { const c = checkShipGh(a); return c.ok ? 'ALLOWED' : c.code; };
  it('permits exactly the listed shapes', () => {
    for (const a of [
      ['repo', 'view', '--json', 'nameWithOwner,visibility,defaultBranchRef'], ['pr', 'view', '--json', 'number,state,statusCheckRollup,url,isDraft'], ['pr', 'view', '894', '--json', 'number,state'],
      ['pr', 'checks', '894', '--json', 'name,state,bucket,link,workflow,startedAt,completedAt'], ['pr', 'checks', '--json', 'name,bucket'],
      ['pr', 'create', '--base', 'dev', '--head', 'feat/IDX-12-x', '--title', 'IDX-12 Add is_sorted helper', '--body-file', '-'],
      ['pr', 'create', '--base', 'dev', '--head', 'feat/IDX-12-x', '--title', 'T', '--body-file', '-', '--draft'], ['run', 'view', '12345', '--log-failed'], ['run', 'rerun', '12345', '--failed'],
    ]) expect(checkShipGh(a), a.join(' ')).toEqual({ ok: true });
  });
  it('refuses gh auth and anything that could sign in or change credentials', () => {
    for (const a of [['auth', 'login'], ['auth', 'status'], ['auth', 'token'], ['auth', 'refresh'], ['auth', 'setup-git'], ['config', 'set', 'editor', 'x'], ['secret', 'set', 'X'], ['ssh-key', 'add', 'k.pub'], ['gpg-key', 'add'], ['token'], ['api', 'user'], ['extension', 'install', 'x/y'], ['alias', 'set', 'a', 'b']]) {
      expect(g(...a), a.join(' ')).toBe('credentials');
    }
  });
  it('refuses pr create with --dry-run, --web, --fill, a missing piece, a repeat, or a body from anywhere but stdin', () => {
    const ok = ['--base', 'dev', '--head', 'feat/x', '--title', 'T', '--body-file', '-'];
    for (const extra of [['--dry-run'], ['--web'], ['-w'], ['--fill'], ['--fill-first'], ['--fill-verbose'], ['-f'], ['--repo', 'a/b'], ['-R', 'a/b'], ['--reviewer', 'x'], ['--assignee', 'x'], ['--no-maintainer-edit'], ['--base', 'main']]) {
      expect(g('pr', 'create', ...ok, ...extra), extra.join(' ')).not.toBe('ALLOWED');
    }
    expect(g('pr', 'create', '--base', 'dev', '--head', 'feat/x', '--title', 'T')).not.toBe('ALLOWED');
    expect(g('pr', 'create', '--base', 'dev', '--head', 'feat/x', '--title', 'T', '--body-file', '/etc/passwd')).not.toBe('ALLOWED');
    expect(g('pr', 'create', '--base', 'dev', '--head', 'feat/x', '--title', '', '--body-file', '-')).not.toBe('ALLOWED');
    expect(g('pr', 'create', '--head', 'feat/x', '--title', 'T', '--body-file', '-')).not.toBe('ALLOWED');
    expect(g('pr', 'create', '--base', 'dev', '--head', 'main', '--title', 'T', '--body-file', '-')).toBe('protected-branch');
    expect(g('pr', 'create')).not.toBe('ALLOWED');
  });
  it('refuses merge, close, edit, ready, comment, review, delete, run cancel and release', () => {
    for (const a of [['pr', 'merge', '894'], ['pr', 'close', '894'], ['pr', 'edit', '894'], ['pr', 'ready', '894'], ['pr', 'comment', '894'], ['pr', 'review', '894'], ['repo', 'delete', 'a/b'], ['repo', 'clone', 'a/b'], ['repo', 'fork'], ['run', 'cancel', '1'], ['run', 'delete', '1'], ['release', 'create', 'v1'], ['workflow', 'run', 'x'], ['issue', 'create'], ['gist', 'create']]) {
      expect(g(...a), a.join(' ')).not.toBe('ALLOWED');
    }
  });
  it('refuses run commands without a numeric id or with the wrong flag, and views with unknown fields', () => {
    for (const a of [['run', 'view', 'abc', '--log-failed'], ['run', 'view', '1', '--log'], ['run', 'view', '1'], ['run', 'view', '1', '--log-failed', '--web'], ['run', 'rerun', '1'], ['run', 'rerun', '1', '--debug'], ['run', 'rerun', '1; rm -rf', '--failed'], ['run', 'rerun', '--failed'], ['pr', 'view', '--json', 'body,secrets'], ['pr', 'view', '--web'], ['pr', 'view', '--json'], ['repo', 'view', '--web'], ['repo', 'view', '--json', 'sshUrl,secretsX']]) {
      expect(g(...a), a.join(' ')).not.toBe('ALLOWED');
    }
  });
  it('refuses empty and global-option arguments', () => {
    expect(g()).toBe('bad-argument');
    expect(g('--repo', 'a/b', 'pr', 'view')).not.toBe('ALLOWED');
    expect(() => assertShipGh(['auth', 'login'])).toThrow(ShipNotAllowed);
  });
  it('the environment of every gh command is data and never prompts', () => {
    expect(REVIEW.allow.gh.env).toMatchObject({ GH_PROMPT_DISABLED: '1', GH_PAGER: 'cat', NO_COLOR: '1' });
  });
});

// =================================================================================================================================
// Secret check
// =================================================================================================================================
// Built from pieces so this file never contains a string a secret scanner would flag.
const fake = {
  aws: ['AK', 'IA', 'ABCDEFGHIJKLMNOP'].join(''),
  gh: ['gh', 'p_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join(''),
  ghPat: ['github', '_pat_', '11ABCDEFG0abcdefghijkl_mnopqrstuvwxyz'].join(''),
  slack: ['xo', 'xb-', '123456789012-abcdefABCDEF'].join(''),
  sk: ['s', 'k-', 'proj-AbCdEfGhIjKlMnOpQrStUvWx'].join(''),
  pem: ['-----BEGIN ', 'RSA PRIVATE KEY', '-----'].join(''),
  assigned: 'abcdefghijklmnop1234',
};
const patch = (path: string, lines: string[], start = 1): string => `diff --git a/${path} b/${path}\nindex 111..222 100644\n--- a/${path}\n+++ b/${path}\n@@ -0,0 +${start},${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}\n`;

describe('IDX-1166 secretScan', () => {
  it.each([
    ['private key header', fake.pem, 'Private key'],
    ['AWS access key id', `key = ${fake.aws}`, 'AWS access key id'],
    ['GitHub token', `export T=${fake.gh}`, 'GitHub token'],
    ['GitHub fine-grained token', `T: ${fake.ghPat}`, 'GitHub token'],
    ['Slack token', `slack ${fake.slack}`, 'Slack token'],
    ['sk- API key', `OPENAI=${fake.sk}`, 'API key'],
    ['api_key assignment', `api_key = "${fake.assigned}"`, 'Secret assigned in code'],
    ['password in JSON', `{"password": "${fake.assigned}"}`, 'Secret assigned in code'],
    ['token with single quotes', `const token: '${fake.assigned}'`, 'Secret assigned in code'],
    ['secret_key', `SECRET_KEY="${fake.assigned}"`, 'Secret assigned in code'],
  ])('finds %s on the added line, with file and line, masked', (_n, line, kind) => {
    const f = secretScan(patch('src/conf.ts', ['const a = 1;', line], 10), ['src/conf.ts']);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ path: 'src/conf.ts', line: 11, kind });
    expect(f[0]!.match).toMatch(/^••••/);
    expect(f[0]!.match.length).toBeLessThanOrEqual(8);
    expect(JSON.stringify(f)).not.toContain(fake.assigned);
    expect(JSON.stringify(f)).not.toContain(fake.gh);
  });

  it('does not flag short values, plain words, or the secret being removed', () => {
    expect(secretScan(patch('a.ts', ['password = "short"', 'const token = getToken();', 'api = "x"']), ['a.ts'])).toEqual([]);
    const removing = `diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,2 +1,1 @@\n-api_key = "${fake.assigned}"\n keep\n`;
    expect(secretScan(removing, ['a.ts'])).toEqual([]);
  });

  it('numbers lines from the hunk header across context and removed lines', () => {
    const p = `diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -5,4 +20,4 @@\n ctx\n-old\n+new\n ctx2\n+T=${fake.gh}\n`;
    expect(secretScan(p, ['a.ts']).map((f) => f.line)).toEqual([23]);
  });

  it('names files that are secrets by their name: .env, .env.local, keys, credentials; passes .env.example and .env.sample', () => {
    expect(secretScan('', ['.env']).map((f) => [f.path, f.line])).toEqual([['.env', null]]);
    expect(secretScan('', ['apps/web/.env.production'])[0]).toMatchObject({ kind: 'secrets file (.env)', line: null });
    expect(secretNameOf('certs/server.pem')).toBe('private key');
    expect(secretNameOf('home/.ssh/id_rsa')).toBe('SSH key');
    expect(secretNameOf('.env.example')).toBeNull();
    expect(secretNameOf('apps/web/.env.sample')).toBeNull();
    expect(secretNameOf('src/environment.ts')).toBeNull();
    expect(secretScan('', ['.env.example', '.env.sample', 'README.md'])).toEqual([]);
  });

  it('keeps a fixed order: names first (in the order of paths), then files and lines of the patch, then pattern order on one line', () => {
    const p = patch('b.ts', [`k=${fake.aws} t=${fake.gh}`, `x=${fake.sk}`], 1) + patch('a.ts', [fake.pem], 3);
    const out = secretScan(p, ['z.pem', 'b.ts', 'a.ts', '.env']);
    expect(out.map((f) => `${f.path}:${f.line}:${f.kind}`)).toEqual([
      'z.pem:null:private key', '.env:null:secrets file (.env)',
      'b.ts:1:AWS access key id', 'b.ts:1:GitHub token', 'b.ts:2:API key', 'a.ts:3:Private key',
    ]);
    expect(secretScan(p, ['z.pem', 'b.ts', 'a.ts', '.env'])).toEqual(out);
  });

  it('reads only the ticked paths when any are given, and one finding per file, line and kind', () => {
    const p = patch('a.ts', [`T=${fake.gh} U=${fake.gh}`]) + patch('other.ts', [`T=${fake.gh}`]);
    expect(secretScan(p, ['a.ts']).map((f) => f.path)).toEqual(['a.ts']);
    expect(secretScan(p, ['a.ts'])).toHaveLength(1);
    expect(secretScan(p, []).map((f) => f.path)).toEqual(['a.ts', 'other.ts']);
  });

  it('masks like the Jira token: four characters of the end, or nothing when the value is short', () => {
    expect(secretScan(patch('a.ts', [`T=${fake.gh}`]), ['a.ts'])[0]!.match).toBe(`••••${fake.gh.slice(-4)}`);
  });

  it('every seed pattern is a valid regular expression and has an id and a label', () => {
    const ids = new Set<string>();
    for (const p of REVIEW.secretPatterns) { expect(() => new RegExp(p.re, p.flags)).not.toThrow(); expect(p.label.length).toBeGreaterThan(0); ids.add(p.id); }
    expect(ids.size).toBe(REVIEW.secretPatterns.length);
  });
});

// =================================================================================================================================
// Schemas: every new field absent parses (an older host), and the new shapes are strict where they must be
// =================================================================================================================================
describe('IDX-1166 schemas', () => {
  const Id = '11111111-1111-4111-8111-111111111111';

  it('an older host\'s FileDiff and files_changed part parse without any new field', () => {
    expect(FileDiff.parse({ path: 'a.ts', patch: '', add: 1, del: 0 })).toEqual({ path: 'a.ts', patch: '', add: 1, del: 0 });
    expect(FilesChangedPart.parse({ type: 'files_changed', files: [{ path: 'a', add: 1, del: 0 }] })).toEqual({ type: 'files_changed', files: [{ path: 'a', add: 1, del: 0 }] });
  });

  it('the new FileDiff and files_changed fields are accepted and typed', () => {
    const d = FileDiff.parse({ path: 'b.ts', patch: '', add: 0, del: 3, status: 'renamed', oldPath: 'a.ts', generated: true, hunkHashes: ['abc'] });
    expect(d).toMatchObject({ status: 'renamed', oldPath: 'a.ts', generated: true, hunkHashes: ['abc'] });
    expect(FileDiff.safeParse({ path: 'b', patch: '', add: 0, del: 0, status: 'copied' }).success).toBe(false);
    expect(FilesChangedPart.parse({ type: 'files_changed', files: [], source: 'snapshot' }).source).toBe('snapshot');
    expect(FilesChangedPart.safeParse({ type: 'files_changed', files: [], source: 'shell' }).success).toBe(false);
  });

  it('review_comments and agent_note are message parts', () => {
    expect(Part.parse({ type: 'review_comments', items: [{ id: 'c1', path: 'a.ts', line: 3, endLine: 3, text: 'x' }] }).type).toBe('review_comments');
    expect(Part.parse({ type: 'agent_note', text: 'Note from IDX' }).type).toBe('agent_note');
    const m = Message.parse({ id: 'm', sessionId: 's', role: 'user', ts: 1, parts: [{ type: 'text', text: 'hi' }, { type: 'agent_note', text: 'n' }] });
    expect(m.parts).toHaveLength(2);
  });

  it('session.revert stays what it was without the new params; the new result field is optional', () => {
    const p = methods['session.revert'].params;
    expect(p.parse({ sessionId: 's', messageId: 'turn:1', path: 'a.ts' })).toEqual({ sessionId: 's', messageId: 'turn:1', path: 'a.ts' });
    expect(p.parse({ sessionId: 's', messageId: 'turn:1', path: 'a.ts', hunk: 1, scope: 'commit', hunkHash: 'h' })).toMatchObject({ scope: 'commit', hunkHash: 'h' });
    expect(p.safeParse({ sessionId: 's', messageId: 'turn:1', path: 'a.ts', scope: 'chat' }).success).toBe(false);
    const r = methods['session.revert'].result;
    expect(r.parse({ path: 'a.ts', reverted: 'file' })).toEqual({ path: 'a.ts', reverted: 'file' });
    expect(r.parse({ path: 'a.ts', reverted: 'hunk', undoToken: 'u1' }).undoToken).toBe('u1');
  });

  it('session.changes: three scopes, optional turn and whitespace, `unavailable` optional', () => {
    const p = methods['session.changes'].params;
    for (const scope of ['turn', 'commit', 'chat']) expect(p.parse({ sessionId: 's', scope })).toEqual({ sessionId: 's', scope });
    expect(p.safeParse({ sessionId: 's', scope: 'all' }).success).toBe(false);
    expect(p.safeParse({ sessionId: 's' }).success).toBe(false);
    const r = methods['session.changes'].result;
    const ok = { source: 'git', files: [], base: { label: 'HEAD a1b2c3d', at: null, sha: null }, chatFiles: [], truncated: false };
    expect(r.parse(ok)).toEqual(ok);
    expect(r.parse({ ...ok, unavailable: 'Not a git repository' }).unavailable).toBe('Not a git repository');
    expect(r.safeParse({ ...ok, source: 'disk' }).success).toBe(false);
  });

  it('review.* methods', () => {
    expect(methods['review.get'].result.parse({ accepted: [{ path: 'a' }, { path: 'b', hunkHash: 'h' }], comments: [], note: null, fixSends: 0, shipHold: false }).accepted).toHaveLength(2);
    expect(methods['review.accept'].params.parse({ sessionId: 's', path: 'a', on: true })).toEqual({ sessionId: 's', path: 'a', on: true });
    expect(methods['review.accept'].params.safeParse({ sessionId: 's', path: 'a' }).success).toBe(false);
    const add = { sessionId: 's', op: 'add', comment: { path: 'a.ts', side: 'new', line: 12, endLine: 12, lineText: ['x'], text: 'Use zip' } };
    expect(methods['review.comment'].params.parse(add)).toEqual(add);
    expect(methods['review.comment'].params.parse({ sessionId: 's', op: 'edit', comment: { id: 'c', text: 'y' } }).op).toBe('edit');
    for (const op of ['delete', 'resolve', 'reopen']) expect(methods['review.comment'].params.parse({ sessionId: 's', op, comment: { id: 'c' } }).op).toBe(op);
    expect(methods['review.comment'].params.safeParse({ sessionId: 's', op: 'send', comment: { id: 'c' } }).success).toBe(false);
    expect(methods['review.comment'].params.safeParse({ sessionId: 's', op: 'add', comment: { id: 'c' } }).success).toBe(false);
    const c = { id: 'c', path: 'a.ts', side: 'old', line: 1, endLine: 2, lineText: ['a', 'b'], text: 't', state: 'outdated', at: 5 };
    expect(methods['review.comment'].result.parse(c)).toEqual(c);
    expect(methods['review.comment'].result.safeParse({ ...c, state: 'gone' }).success).toBe(false);
    expect(methods['review.sendComments'].params.parse({ sessionId: 's', ids: ['a'] }).ids).toEqual(['a']);
    expect(methods['review.sendComments'].params.safeParse({ sessionId: 's', ids: [] }).success).toBe(false);
    expect(methods['review.sendComments'].params.safeParse({ sessionId: 's', ids: ['a'], delivery: 'redirect' }).success).toBe(false);
  });

  it('git.* methods carry the shapes of spec 8.2', () => {
    const status = { repo: true, branch: 'idx/abc', copy: true, protected: false, defaultBranch: 'main', upstream: null, ahead: 0, behind: 0, dirty: 2, lastCommit: null };
    expect(methods['git.status'].result.parse(status)).toEqual(status);
    expect(methods['git.status'].result.parse({ ...status, lastCommit: { sha: 'a1b2c3d', subject: 's', pushed: false } }).lastCommit?.pushed).toBe(false);
    const plan = { files: [{ path: 'a', status: 'modified', add: 1, del: 0, fromChat: true, untracked: false, unreviewed: 2 }], secrets: [{ path: '.env', line: null, kind: 'secrets file (.env)', match: '.env' }], draft: { subject: 's', body: 'b' }, branch: { name: 'main', protected: true, suggested: 'feat/IDX-1-x' }, otherWriter: null, identity: true };
    expect(methods['git.commitPlan'].result.parse(plan)).toEqual(plan);
    expect(methods['git.commit'].params.parse({ sessionId: 's', paths: ['a'], subject: 's', body: '' })).toMatchObject({ paths: ['a'] });
    expect(methods['git.commit'].params.safeParse({ sessionId: 's', paths: [], subject: 's', body: '' }).success).toBe(false);
    expect(methods['git.commit'].params.parse({ sessionId: 's', paths: ['a'], subject: 's', body: '', newBranch: 'feat/x', confirmProtected: true, secretsReviewed: true }).secretsReviewed).toBe(true);
    expect(methods['git.commit'].result.parse({ sha: 'a1b2c3d', branch: 'feat/x' })).toEqual({ sha: 'a1b2c3d', branch: 'feat/x' });
    expect(methods['git.undoCommit'].params.parse({ sessionId: 's', sha: 'a1b2c3d' }).sha).toBe('a1b2c3d');
    expect(methods['git.renameBranch'].result.parse({ branch: 'feat/y' })).toEqual({ branch: 'feat/y' });
  });

  it('pr.* methods and the pr event', () => {
    const plan = { repo: 'o/r', visibility: 'public', url: 'https://github.com/o/r.git', base: 'dev', bases: ['dev', 'main'], head: 'feat/x', pushed: false, commits: [{ sha: 'a1b2c3d', subject: 's' }], title: 't', body: 'b', key: null, draft: false };
    expect(methods['pr.plan'].result.parse(plan)).toEqual(plan);
    expect(methods['pr.plan'].result.safeParse({ ...plan, visibility: 'secret' }).success).toBe(false);
    expect(methods['pr.create'].params.parse({ sessionId: 's', base: 'dev', title: 't', body: '', draft: true }).draft).toBe(true);
    expect(methods['pr.create'].params.safeParse({ sessionId: 's', base: 'dev', title: 't', body: '' }).success).toBe(false);
    const info = { number: 894, state: 'OPEN', checks: 'failing', draft: false, url: 'https://github.com/o/r/pull/894' };
    expect(methods['pr.create'].result.parse(info)).toEqual(info);
    const check = { name: 'build', workflow: 'CI', state: 'FAILURE', bucket: 'fail', link: 'https://github.com/o/r/actions/runs/1/job/2', startedAt: '2026-11-10T10:00:00Z', completedAt: null };
    expect(PrCheck.parse(check)).toEqual(check);
    expect(PrCheck.safeParse({ ...check, bucket: 'unknown' }).success).toBe(false);
    for (const b of ['pass', 'fail', 'pending', 'skipping', 'cancel']) expect(PrCheck.parse({ ...check, bucket: b }).bucket).toBe(b);
    expect(methods['pr.checks'].result.parse(null)).toBeNull();
    expect(methods['pr.checks'].result.parse({ pr: info, checks: [check] })?.checks).toHaveLength(1);
    expect(methods['pr.failureReport'].result.parse({ text: 'x', failing: 2 }).failing).toBe(2);
    expect(methods['pr.sendFailure'].result.parse({ messageId: 'm' })).toEqual({ messageId: 'm' });
    expect(methods['pr.rerunFailed'].result.parse({})).toEqual({});
    expect(methods['pr.shipHold'].params.parse({ sessionId: 's', on: false }).on).toBe(false);
    expect(events.pr.parse({ type: 'pr', sessionId: 's', pr: info, checks: [check] }).checks).toHaveLength(1);
    expect(events.pr.parse({ type: 'pr', sessionId: 's', pr: null, checks: [] }).pr).toBeNull();
    void Id;
  });

  it('new method names exist exactly once and the existing session.event union is unchanged', () => {
    for (const m of ['session.changes', 'session.revertUndo', 'review.get', 'review.accept', 'review.comment', 'review.sendComments', 'git.status', 'git.commitPlan', 'git.commit', 'git.undoCommit', 'git.renameBranch', 'pr.plan', 'pr.create', 'pr.checks', 'pr.failureReport', 'pr.sendFailure', 'pr.rerunFailed', 'pr.shipHold']) expect(methods).toHaveProperty([m]);
    expect(SessionEvent.safeParse({ type: 'next_steps', suggestions: [] }).success).toBe(true);
  });
});

// =================================================================================================================================
// Phone allow-list and compatibility with older phones
// =================================================================================================================================
describe('IDX-1166 phone', () => {
  it('may read the PR and the review state and send the failure; may not commit, push, revert, accept or comment', () => {
    const phone = new Set<string>(PHONE_REMOTE.methods);
    for (const m of ['pr.status', 'pr.checks', 'review.get', 'pr.failureReport', 'pr.sendFailure']) expect(phone.has(m), m).toBe(true);
    for (const m of ['session.changes', 'session.revert', 'session.revertUndo', 'review.accept', 'review.comment', 'review.sendComments', 'git.status', 'git.commitPlan', 'git.commit', 'git.undoCommit', 'git.renameBranch', 'pr.plan', 'pr.create', 'pr.rerunFailed', 'pr.shipHold']) {
      expect(phone.has(m), m).toBe(false);
    }
    expect(PHONE_REMOTE.events as readonly string[]).toContain('pr');
    for (const e of ['session.event', 'attention.changed', 'project.changed', 'project.removed', 'snooze.changed']) expect(PHONE_REMOTE.events as readonly string[]).toContain(e);
  });

  it('an older Mac is told apart: released fixtures before the first published release that carries the feature lack it, and that release and every later one offer it', () => {
    const f = PHONE_COMPAT.features.find((x) => x.id === 'review.ship');
    expect(f?.methods).toEqual(['pr.status', 'pr.checks', 'review.get', 'pr.failureReport', 'pr.sendFailure']);
    const dir = join(fileURLToPath(new URL('..', import.meta.url)), COMPAT_CONTRACT.dir);
    const files = readdirSync(dir).filter((n) => /^\d+\.\d+\.\d+\.json$/.test(n));
    // 0.1.82's tag has the feature (the frozen table still says so) but that build was never published, so its fixture is not a released phone.
    expect(files).toContain('0.1.82.json');
    expect(files.filter((n) => isReleasedVersion(n.replace(/\.json$/, '')))).not.toContain('0.1.82.json');
    // A 0.1.81 Mac does not have the feature. The first code that does is 0.1.82, which users never received.
    expect(f?.since).toBe('0.1.82');
    expect(legacyFeatures('0.1.81')).not.toContain('review.ship');
    expect(legacyFeatures('0.1.82')).toContain('review.ship');
    const released = files
      .map((file) => JSON.parse(readFileSync(join(dir, file), 'utf8')) as ProtocolSnapshot)
      .filter((v) => isReleasedVersion(v.version));
    // Smallest released version at or after `since`: the first published release that carries the feature (0.1.83 while 0.1.82 stays unpublished).
    const firstPublished = released.map((v) => v.version).filter((v) => compareVersions(v, f!.since) >= 0).sort(compareVersions)[0];
    expect(firstPublished, 'a released fixture at or after since').toBeDefined();
    const phone81 = released.find((v) => v.version === '0.1.81');
    expect(phone81, '0.1.81 fixture').toBeDefined();
    for (const m of f!.methods) expect(phone81!.phoneMethods, `0.1.81 ${m}`).not.toContain(m);
    for (const v of released) {
      const offers = compareVersions(v.version, firstPublished!) >= 0;
      for (const m of f!.methods) expect(v.phoneMethods.includes(m), `${v.version} ${offers ? 'offers' : 'lacks'} ${m}`).toBe(offers);
    }
  });

  it('every released phone still reads what the new host sends: the newest recorded decoders accept the new FileDiff, files_changed and parts (lenient list decode)', () => {
    const dir = join(fileURLToPath(new URL('..', import.meta.url)), COMPAT_CONTRACT.dir);
    const files = readdirSync(dir).filter((n) => /^\d+\.\d+\.\d+\.json$/.test(n)).sort((a, b) => compareVersions(a.replace('.json', ''), b.replace('.json', '')));
    expect(files.length).toBeGreaterThan(0);
    const diff = { path: 'b.ts', patch: '@@', add: 1, del: 1, status: 'renamed', oldPath: 'a.ts', generated: false, hunkHashes: ['h'] };
    const msg = {
      id: 'm', sessionId: 's', role: 'user', ts: 1,
      parts: [{ type: 'text', text: 'hi' }, { type: 'files_changed', files: [{ path: 'a', add: 1, del: 0 }], diff: true, source: 'snapshot' }, { type: 'review_comments', items: [{ id: 'c', path: 'a', line: 1, endLine: 1, text: 't' }] }, { type: 'agent_note', text: 'n' }],
    };
    for (const file of files.slice(-COMPAT_CONTRACT.window)) {
      const snap = JSON.parse(readFileSync(join(dir, file), 'utf8')) as ProtocolSnapshot;
      const d = snap.methods['session.diff'];
      if (d) expect(validateLenient(d.result, [diff]), `${snap.version} session.diff`).toEqual({ problems: [], dropped: 0 });
      const m = snap.methods['session.messages'];
      if (m) {
        const r = validateLenient(m.result, { messages: [msg], pendingPermissions: [] });
        expect(r.problems, `${snap.version} session.messages`).toEqual([]);
        expect(r.dropped, `${snap.version} dropped`).toBeLessThanOrEqual(1);
      }
    }
  });

  it('a phone from before this wave, reading with the real lenient decoder, skips only the two new parts and keeps the message and its text', () => {
    const known = Part.options.filter((o) => !['review_comments', 'agent_note'].includes(String((o.shape.type as { value?: string }).value)));
    expect(known.length).toBe(Part.options.length - 2);
    const OldMessage = z.object({ id: z.string(), role: z.string(), parts: z.array(z.discriminatedUnion('type', known as [typeof known[0], ...typeof known])) });
    const msg = {
      id: 'm', role: 'user',
      parts: [{ type: 'text', text: 'Review comments on your changes (1).' }, { type: 'review_comments', items: [{ id: 'c', path: 'a', line: 1, endLine: 1, text: 't' }] }, { type: 'agent_note', text: 'n' }, { type: 'files_changed', files: [{ path: 'a', add: 1, del: 0 }], source: 'snapshot' }],
    };
    const r = decodeLenient(z.array(OldMessage), [msg]);
    expect(r).toMatchObject({ ok: true, dropped: 2 });
    if (r.ok) expect(r.data[0]!.parts.map((p) => p.type)).toEqual(['text', 'files_changed']);
  });

  it('the new host still parses a message and a diff as the oldest recorded host sent them', () => {
    expect(Message.safeParse({ id: 'm', sessionId: 's', role: 'assistant', ts: 1, parts: [{ type: 'files_changed', files: [{ path: 'a', add: 1, del: 0 }], diff: true }] }).success).toBe(true);
    expect(methods['session.diff'].result.parse([{ path: 'a', patch: '', add: 0, del: 0 }])).toHaveLength(1);
  });
});

// =================================================================================================================================
// Words: the exact text of the spec
// =================================================================================================================================
describe('IDX-1166 words', () => {
  const C = REVIEW.copy;

  it('the message of line comments is the spec\'s section 4.3, byte for byte', () => {
    const text = C.commentsMessage([
      { path: 'src/sort.py', line: 12, endLine: 12, quoted: ['return all(values[i] <= values[i + 1] for i in range(len(values) - 1))'], text: 'Use zip here; this reads twice.' },
      { path: 'src/sort.py', line: 20, endLine: 24, removed: true, quoted: ['assert is_sorted([1, 2, 3])', '…'], text: 'Keep these asserts.' },
      { path: 'README.md', line: 3, endLine: 3, quoted: ['## Usage'], text: 'Add one example.' },
    ]);
    expect(text).toBe([
      'Review comments on your changes (3). Address each one, then reply with what you changed for each number.', '',
      '1. src/sort.py, line 12:', '   > return all(values[i] <= values[i + 1] for i in range(len(values) - 1))', '   Use zip here; this reads twice.', '',
      '2. src/sort.py, lines 20-24 (removed lines):', '   > assert is_sorted([1, 2, 3])', '   > …', '   Keep these asserts.', '',
      '3. README.md, line 3:', '   > ## Usage', '   Add one example.',
    ].join('\n'));
  });

  it('quotes at most 6 lines then "> …", and indents a many-line comment', () => {
    const lines = Array.from({ length: 9 }, (_, i) => `l${i + 1}`);
    const t = C.commentItem(1, { path: 'a.ts', line: 1, endLine: 9, quoted: lines, text: 'one\ntwo' });
    expect(t).toBe(['1. a.ts, lines 1-9:', ...lines.slice(0, 6).map((l) => `   > ${l}`), '   > …', '   one', '   two'].join('\n'));
    expect(C.commentItem(1, { path: 'a.ts', line: 1, endLine: 6, quoted: lines.slice(0, 6), text: 't' })).not.toContain('…');
  });

  it('the note after a revert is the spec\'s section 4.4', () => {
    const note = C.agentNote.build([C.agentNote.file('src/a.ts', 3), C.agentNote.hunk('src/b.ts', 2, 3, 40, 52)], 'Now add tests.');
    expect(note).toBe('Note from IDX: since your last reply the owner undid some of your changes. src/a.ts: whole file put back to before reply 3. src/b.ts: change 2 of 3 put back (lines 40-52). Re-read these files before editing them again.\n\nNow add tests.');
    expect(C.toldTheAgent(2)).toBe('Told the agent: 2 files undone');
  });

  it('the failure report is the spec\'s section 6.4', () => {
    const t = C.failureReport({
      number: 894, title: 'IDX-12 Add is_sorted helper', branch: 'feat/IDX-12-sort-helper', sha: 'a1b2c3d', total: 9,
      failed: [{ name: 'build / typecheck', state: 'failure', link: 'https://github.com/o/r/actions/runs/1/job/2', log: 'error TS2322\nline 2' }, { name: 'lint', state: 'failure', link: 'https://github.com/o/r/runs/3' }],
    });
    expect(t).toBe([
      'The pull request checks failed. PR #894 "IDX-12 Add is_sorted helper", branch feat/IDX-12-sort-helper, commit a1b2c3d.', '',
      'Failed checks (2 of 9):',
      '1. build / typecheck: failure. https://github.com/o/r/actions/runs/1/job/2', '   Last lines of the log:', '   error TS2322', '   line 2',
      '2. lint: failure. https://github.com/o/r/runs/3', '',
      'Fix the cause on this branch and run the same check locally if you can. Do not push and do not change the pull request: stop when the fix is ready and say what you changed. The owner will review and push.',
    ].join('\n'));
  });

  it('the card and chip words are the spec\'s', () => {
    expect(C.card.files(3)).toBe('3 files changed');
    expect(C.card.files(1)).toBe('1 file changed');
    expect(C.card.partlyReverted(3, 1)).toBe('3 files changed · 1 undone');
    expect(C.card.undone(3)).toBe('Undone · 3 files put back');
    expect(C.card.uncommitted('idx/abc123')).toBe('Uncommitted on idx/abc123');
    expect(C.card.committed('a1b2c3d', 'feat/IDX-12-x')).toBe('Committed a1b2c3d on feat/IDX-12-x');
    expect(C.card.pushed('origin/feat/IDX-12-x')).toBe('Pushed to origin/feat/IDX-12-x');
    expect(C.card.prRunning(894, 3, 9)).toBe('PR #894 · Checks running 3 of 9');
    expect(C.card.prPassing(894)).toBe('PR #894 · Checks passed');
    expect(C.card.prFailing(894, 2, ['build', 'lint'])).toBe('PR #894 · 2 checks failing: build, lint');
    expect(C.card.prMerged(894)).toBe('PR #894 merged');
    expect(C.card.unknownEdits).toBe('This agent did not report file edits');
    expect(C.chip.running(3, 9)).toBe('Checks running 3 of 9');
    expect(C.chip.failing(2)).toBe('2 checks failing');
    expect(C.notify(894, 2)).toBe('PR #894: 2 checks failing');
    expect(C.thirdSend(2)).toBe('The agent has already tried 2 times on this PR. This would be try 3. Send again?');
    expect(C.fixSent('4m')).toBe('Fix sent 4m ago · waiting for the agent');
    expect(C.ship.rejected).toBe('The remote branch has commits this one does not. Pull and merge by hand, then push again.');
    expect(C.ship.ghSignedOut).toBe('gh is not signed in: run gh auth login in a terminal');
    expect(C.sheet.noIdentity).toBe('Git has no name and email for this folder. Set them with git config, then commit.');
    expect(C.sheet.otherWriter('Fix sort')).toBe('Fix sort is working in this folder. Wait for it, or start this work in a chat copy.');
    expect(C.revertRefused).toBe('This file changed again after the reply. Undo it under “Since last commit”.');
    expect(C.generatedRow(4210, 3900)).toBe('Generated · +4,210 −3,900 · Show');
    expect(C.showAllLines(12340)).toBe('Show all 12,340 lines');
    expect(C.binary('24 KB', '31 KB')).toBe('Binary file · 24 KB → 31 KB');
    expect(C.tooLarge('2.4 MB')).toBe('Too large to show (2.4 MB)');
    expect(C.rerun.confirm('123')).toBe('gh run rerun 123 --failed');
    expect(C.rerun.cost).toBe('This uses GitHub Actions minutes');
    expect(C.risk.high).toBe('High risk');
    expect(C.notNow).toBe('Not now');
  });

  it('the commit draft and the PR body follow sections 5.3 and 5.6', () => {
    expect(C.ship.subject('Add sort helper', 'IDX-12')).toBe('IDX-12 Add sort helper');
    expect(C.ship.subject('Add sort helper', null)).toBe('Add sort helper');
    const long = C.ship.subject('x'.repeat(100), 'IDX-12');
    expect(long.length).toBe(72);
    expect(long.endsWith('…')).toBe(true);
    expect(C.ship.commitBody(['Added is_sorted.', 'Wrote tests.'], 7, 210, 34)).toBe('Added is_sorted.\nWrote tests.\n\nFiles: 7 (+210 −34)');
    expect(C.ship.commitBody(Array.from({ length: 12 }, (_, i) => `t${i}`), 1, 1, 0).split('\n').length).toBe(8 + 2);
    const body = C.ship.body({ title: 'Add sort helper', what: ['Added is_sorted.'], files: [{ path: 'src/sort.py', add: 18, del: 2 }], add: 18, del: 2, checks: [{ command: 'pnpm test', state: 'passed' }, { command: 'pnpm typecheck', state: 'unknown' }] });
    expect(body.split('\n')[0]).toBe('What changed'); // IDX-1183: the first line is not the title again
    expect(body).toBe('What changed\n- Added is_sorted.\n\nFiles: 1 (+18 −2)\n- src/sort.py +18 −2\n\nChecks run in the chat: pnpm test (passed), pnpm typecheck (result not known)\nChat: Add sort helper (IDX)');
    const many = C.ship.body({ title: 't', what: [], files: Array.from({ length: 33 }, (_, i) => ({ path: `f${i}`, add: 1, del: 0 })), add: 33, del: 0, checks: [] });
    expect(many).toContain('- and 3 more');
    expect(many).toContain('No check ran in the chat');
  });

  it('numbers of the spec: limits, polling and fix guard', () => {
    expect(REVIEW.largeFiles).toBe(20);
    expect(REVIEW.largeLines).toBe(1500);
    expect(REVIEW.maxLinesShown).toBe(5000);
    expect(REVIEW.checks).toMatchObject({ pollMs: 10_000, idlePollMs: 180_000, stopAfterMs: 6 * 60 * 60_000, maxPolled: 20, logLines: 120, logChars: 6000, failuresBeforeStop: 3 });
    // One pull request at the fast rate (2 gh commands) plus the other 19 at the idle rate.
    const hour = 60 * 60_000;
    const worst = 2 * (hour / REVIEW.checks.pollMs) + (REVIEW.checks.maxPolled - 1) * 2 * (hour / REVIEW.checks.idlePollMs);
    expect(worst).toBeLessThanOrEqual(1_500);
    expect(REVIEW.checkCommands).toBe('test|typecheck|lint|check|build');
    expect(REVIEW.generated).toEqual(['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'Cargo.lock', 'poetry.lock', '*.min.js', '*.map', 'dist/', 'build/', '__snapshots__/', '*.snap']);
  });
});
