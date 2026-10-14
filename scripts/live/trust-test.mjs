#!/usr/bin/env node
// Trust & permissions check (ticket 169/170): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/trust-test.mjs [outDir]
//
// A hidden scratch IDX Dev (scratch data dir AND scratch HOME) with the REAL Claude driver on a fake `claude`
// (scripts/live/fake-claude-perm.mjs) that asks exactly when the real CLI's permission mode would. Never the user's
// ~/.claude.json, ~/.claude, ~/.gemini, IDX data, Keychain or screen; no sign-in.
//   1. Careful (ask): a Bash call is asked; Balanced (accept-edits): an Edit is not asked, Bash is; Full (bypass): nothing is.
//   2. Pre-trust: trust.folder on the Balanced and Full projects writes hasTrustDialogAccepted into the SCRATCH
//      .claude.json (other keys kept, backup made) and TRUST_FOLDER into the scratch trustedFolders.json; the Careful
//      project is never trusted, so its fake CLI would show the trust dialog (trusted:false) while the other two would not.
//   3. The real ~/.claude.json was not touched (mtime compared, read-only stat) and no backup appeared beside it.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, hostRpc, killLeftovers, launch, log, results, sleep, until } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-trust-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-trust-scratch-')));
// IDX_LIVE_PORT_OFFSET: a second live run at the same time (another agent) shifts every debug port.
const PORT_OFFSET = Number(process.env.IDX_LIVE_PORT_OFFSET ?? 0);
const PORTS = { cdp: 9501 + PORT_OFFSET, inspector: 9502 + PORT_OFFSET };
const { list, check } = results();
const { TRUST_LEVELS } = await import(pathToFileURL(join(ROOT, 'packages/protocol/dist/config.js')).href);

const BIN = join(DIR, 'bin');
const HOME = join(DIR, 'home');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(HOME, '.gemini'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-perm.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const LOG = join(DIR, 'fake-claude.jsonl');
writeFileSync(LOG, '');
const events = () => readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const stateFile = join(HOME, '.claude.json');
const seed = { numStartups: 3, theme: 'dark', projects: { '/elsewhere': { allowedTools: ['Bash(ls:*)'], hasTrustDialogAccepted: false } } };
writeFileSync(stateFile, JSON.stringify(seed, null, 2));
const realState = join(homedir(), '.claude.json');
const realBefore = existsSync(realState) ? statSync(realState).mtimeMs : null; // read-only stat, nothing is opened
// IDX-219: the user's real IDX leaves its own `.idx-backup` there whenever it pre-trusts a folder, so "no backup" would fail on any
// machine that runs IDX. What must hold is that THIS run neither created nor rewrote it: compare its mtime (null = absent) before/after.
const backupMtime = () => (existsSync(realState + '.idx-backup') ? statSync(realState + '.idx-backup').mtimeMs : null);
const realBackupBefore = backupMtime();

let run;
let host;
try {
  run = await launch(DIR, PORTS, { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: LOG, PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` });
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);

  const mk = async (name) => { const path = join(DIR, 'projects', name); mkdirSync(path, { recursive: true }); return { path, project: await host.call('project.create', { path }) }; };
  const careful = await mk('careful');
  const balanced = await mk('balanced');
  const full = await mk('full');

  // 2. pre-trust only for the two that are not Careful (what the app does when a project opens at that level)
  const t1 = await host.call('trust.folder', { projectId: balanced.project.id });
  const t2 = await host.call('trust.folder', { projectId: full.project.id });
  const t2again = await host.call('trust.folder', { projectId: full.project.id });
  const state = JSON.parse(readFileSync(stateFile, 'utf8'));
  check('trust.folder trusts Claude for Balanced and Full projects', t1.claude === 'trusted' && t2.claude === 'trusted'
    && state.projects[balanced.path]?.hasTrustDialogAccepted === true && state.projects[full.path]?.hasTrustDialogAccepted === true, { t1, t2 });
  check('idempotent: a second call changes nothing', t2again.claude === 'already' && t2again.gemini === 'already', t2again);
  check('other keys kept; Careful project not trusted', state.numStartups === 3 && state.theme === 'dark' && state.projects['/elsewhere']?.allowedTools?.[0] === 'Bash(ls:*)' && !state.projects[careful.path], Object.keys(state.projects));
  check('a backup of the pre-edit file was made', existsSync(stateFile + '.idx-backup'));
  const gem = JSON.parse(readFileSync(join(HOME, '.gemini', 'trustedFolders.json'), 'utf8'));
  check('Gemini trustedFolders.json (scratch) holds TRUST_FOLDER for both', gem[balanced.path] === 'TRUST_FOLDER' && gem[full.path] === 'TRUST_FOLDER' && !(careful.path in gem), gem);

  // 1. modes: what each trust level asks
  const run1 = async (p, level, prompt) => {
    const mode = TRUST_LEVELS[level].mode;
    const s = await host.call('session.create', { projectId: p.project.id, kind: 'claude', profileId: 'personal', permissionMode: mode });
    await host.call('session.send', { id: s.id, input: { text: prompt } });
    const asked = await until(`${level} ${prompt}: ask or run`, async () => {
      const m = await host.call('session.messages', { id: s.id });
      if (m.pendingPermissions?.length) return { asked: true, perm: m.pendingPermissions[0] };
      return m.messages.some((x) => x.role === 'assistant') ? { asked: false } : null;
    }, 20000);
    if (asked.asked) await host.call('session.answerPermission', { id: s.id, permissionId: asked.perm.id, decision: 'deny' });
    return asked.asked;
  };
  // IDX-219: `!bash` runs `ls`, which smart approvals (IDX-179) rule SAFE and answer at once for an unfocused chat, so the card
  // vanished before this poll saw it. `!sudo` is SERIOUS: smart approvals never answer it, so what is asked is what the trust level asks.
  check('Careful: a Bash call is asked', (await run1(careful, 'careful', '!sudo')) === true);
  check('Balanced: an Edit is not asked', (await run1(balanced, 'balanced', '!edit')) === false);
  check('Balanced: a Bash call is asked', (await run1(balanced, 'balanced', '!sudo')) === true);
  check('Full access: Bash is never asked', (await run1(full, 'full', '!sudo')) === false);
  await sleep(500);
  const ev = events();
  const starts = ev.filter((e) => e.event === 'start');
  const trustedOf = (p) => starts.filter((e) => e.cwd === p.path).map((e) => e.trusted);
  check('the CLI sees the folder as trusted for Balanced and Full, untrusted for Careful (its trust dialog would show only there)',
    trustedOf(balanced).every(Boolean) && trustedOf(full).every(Boolean) && trustedOf(careful).length > 0 && trustedOf(careful).every((t) => !t), { careful: trustedOf(careful), balanced: trustedOf(balanced), full: trustedOf(full) });
  check('modes reached the CLI: default / acceptEdits / bypassPermissions', starts.some((e) => e.cwd === careful.path && e.mode === 'default') && starts.some((e) => e.cwd === balanced.path && e.mode === 'acceptEdits') && starts.some((e) => e.cwd === full.path && e.mode === 'bypassPermissions'), starts.map((e) => [e.cwd.split('/').pop(), e.mode, (e.args ?? []).filter((a) => /permission|dangerous/.test(a)).join(' ')]));
  check('asks logged: careful Bash, balanced Bash only; none for full', ev.filter((e) => e.event === 'asked').map((e) => `${e.tool}/${e.mode}`).sort().join() === 'Bash/acceptEdits,Bash/default', ev.filter((e) => e.event === 'asked'));

  // 2b. terminal handoff keeps the chat's CURRENT mode (ticket 169): a chat that started in Careful, switched to Bypass mid-chat
  const hs = await host.call('session.create', { projectId: full.project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  await host.call('session.send', { id: hs.id, input: { text: 'hello' } });
  await until('handoff chat replied', async () => (await host.call('session.messages', { id: hs.id })).messages.some((x) => x.role === 'assistant'), 20000);
  await host.call('session.setMode', { id: hs.id, mode: 'bypass' });
  const before = events().filter((e) => e.event === 'start').length;
  await host.call('terminal.open', { terminalId: 'term-handoff', projectId: full.project.id, cwd: full.path, cols: 100, rows: 30, launch: { type: 'claude-handoff', sessionId: hs.id } });
  const tstart = await until('terminal claude started', async () => events().filter((e) => e.event === 'start').slice(before).find((e) => (e.args ?? []).includes('--resume')), 20000).catch(() => null);
  check('Open in terminal: claude starts with --permission-mode bypassPermissions (the live mode), not the user default', !!tstart && tstart.args.join(' ').includes('--permission-mode bypassPermissions'), tstart?.args);

  // 3. the real files were not touched
  const realAfter = existsSync(realState) ? statSync(realState).mtimeMs : null;
  check('the real ~/.claude.json was not touched and got no backup', realBefore === realAfter && backupMtime() === realBackupBefore, { realBefore, realAfter, backupBefore: realBackupBefore, backupAfter: backupMtime() });
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  try { host?.close(); } catch { /* gone */ }
  try { await run?.close(); } catch { /* gone */ }
  await sleep(1000);
  const left = killLeftovers(DIR);
  if (left.length > 0) check('teardown: nothing of this run outlives it', false, left.map((r) => r.command.slice(0, 120)));
  writeFileSync(join(OUT, 'trust-results.json'), JSON.stringify(list, null, 2));
  rmSync(DIR, { recursive: true, force: true });
}
const failed = list.filter((c) => !c.ok);
log(`${list.length - failed.length}/${list.length} checks passed; results in ${OUT}`);
process.exit(failed.length === 0 ? 0 : 1);
