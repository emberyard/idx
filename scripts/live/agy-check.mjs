#!/usr/bin/env node
// Antigravity support check (ticket 275): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/agy-check.mjs [outDir]            (pnpm live:agy)
//
// A hidden scratch IDX Dev whose login shell finds a FAKE agy (scripts/live/fake-agy-terminal.mjs; never Google, never a
// real login, never the user's ~/.gemini, Keychain or screen). It proves, with output:
//   1. two Antigravity accounts get two different, separate HOME folders (the banner each fake prints names its own);
//   2. the fake is started with NO headless flag (-p / stream-json) and with the account env only;
//   3. nothing was written to the scratch "real" HOME (the host's HOME) by either account;
//   4. IDX sends nothing to the terminal (the fake's typed-input log stays empty until this script types as the "user");
//   5. Check is local only: "unknown" before the fake saved a login, "signed-in" after, and no extra agy process starts;
//   6. an exited agy shows done; Resume runs `agy --conversation <id>` in the same account's home, only when asked;
//   7. switching a started Antigravity chat to another account is refused (no rotation).
//   8. (IDX-734) the chat's Mode is agy's launch flag: Auto -> `--mode auto`, Bypass -> `--dangerously-skip-permissions`; a mode change on a
//      running chat starts nothing and changes nothing on screen, and the next Resume carries it (`--conversation <id> --mode plan`).
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hold, hostRpc, killLeftovers, launch, log, results, sleep, until, livePorts } from './lib.mjs';

const args = process.argv.slice(2);
const OUT = args[0] && !args[0].startsWith('--') ? args[0] : mkdtempSync(join(tmpdir(), 'idx-agy-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-agy-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { check, list } = results();

const BIN = join(DIR, 'bin');
const HOME = join(DIR, 'home'); // the scratch host's own HOME: must stay free of anything the fake agy writes
mkdirSync(BIN, { recursive: true });
mkdirSync(HOME, { recursive: true });
const body = readFileSync(join(ROOT, 'scripts/live/fake-agy-terminal.mjs'), 'utf8').replace(/^#!.*\n/, '');
writeFileSync(join(BIN, 'agy'), `#!${process.execPath}\n${body}`);
chmodSync(join(BIN, 'agy'), 0o755);
// The scratch login shell finds the fake first (HOME is scratch, so no real rc file is read).
writeFileSync(join(HOME, '.zprofile'), `export PATH="${BIN}:/usr/bin:/bin:/usr/sbin:/sbin"\n`);
const LOG = join(DIR, 'fake-agy.jsonl');
writeFileSync(LOG, '');
const calls = () => readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
// The login shell's own history/session files are a terminal's business, not agy's.
const listing = (d) => { const out = []; const walk = (p) => { for (const e of readdirSync(p, { withFileTypes: true })) { const f = join(p, e.name); if (e.isDirectory()) walk(f); else out.push(f.slice(d.length)); } }; walk(d); return out.filter((f) => !/^\/\.zsh(_history|_sessions|compdump)/.test(f)).sort(); };

let run;
let host;
const getSession = async (id) => (await host.call('session.list', {})).find((x) => x.id === id);
try {
  run = await launch(DIR, PORTS, { IDX_FAKE_DRIVER: '0', IDX_AGY_PATH: join(BIN, 'agy'), FAKE_AGY_LOG: LOG });
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20_000);
  const homeBefore = listing(HOME);

  const proj = join(DIR, 'projects', 'alpha');
  mkdirSync(proj, { recursive: true });
  const project = await host.call('project.create', { path: proj });
  const a = await host.call('account.create', { kind: 'antigravity-google', label: 'Pro one', config: { googleAccountType: 'personal' } });
  const b = await host.call('account.create', { kind: 'antigravity-google', label: 'Work', config: { googleAccountType: 'workspace' } });
  check('two accounts have different folders', a.folder !== b.folder && a.folder.endsWith('agy-home') && b.folder.endsWith('agy-home'), { a: a.folder, b: b.folder });
  check('Check before any sign-in cannot say signed in', (await host.call('account.status', { id: a.id })).state === 'unknown');

  const chat = async (account) => {
    const s = await host.call('session.create', { projectId: project.id, profileId: account.id, kind: 'gemini', permissionMode: 'ask' });
    await until(`agy banner for ${account.label}`, async () => {
      const t = await host.call('terminal.open', { terminalId: `gemini-${s.id}`, projectId: project.id, cwd: proj, cols: 100, rows: 30 });
      return t.reattached && t.replay.includes('FAKE-AGY-BANNER');
    }, 30_000);
    const t = await host.call('terminal.open', { terminalId: `gemini-${s.id}`, projectId: project.id, cwd: proj, cols: 100, rows: 30 });
    return { s, replay: t.replay };
  };
  const ca = await chat(a);
  const cb = await chat(b);
  const homeOf = (r) => /home=(\S+)/.exec(r)?.[1];
  check('each account started agy with its own HOME', homeOf(ca.replay) === a.folder && homeOf(cb.replay) === b.folder, { a: homeOf(ca.replay), b: homeOf(cb.replay) });
  check('both homes differ from each other and from the host HOME', homeOf(ca.replay) !== homeOf(cb.replay) && ![homeOf(ca.replay), homeOf(cb.replay)].includes(HOME));
  check('the fake got the routing marker and no ADC switch', /agent=antigravity/.test(ca.replay) && /adc=\s/.test(ca.replay), ca.replay.slice(0, 200));
  const started = calls();
  check('agy was started with NO arguments at all (no -p, no stream-json, no flag)', started.length === 2 && started.every((c) => c.args.length === 0), started);
  check('nothing was written to the host HOME by either account', JSON.stringify(listing(HOME)) === JSON.stringify(homeBefore), { before: homeBefore, after: listing(HOME) });
  check('each account kept its own saved login in its own folder', existsSync(join(a.folder, '.gemini/antigravity-cli/antigravity-oauth-token')) && existsSync(join(b.folder, '.gemini/antigravity-cli/antigravity-oauth-token')));
  check('IDX typed nothing: no FAKE-AGY-TYPED line yet', !ca.replay.includes('FAKE-AGY-TYPED') && !cb.replay.includes('FAKE-AGY-TYPED'));

  const st = await host.call('account.status', { id: a.id });
  check('Check is local: signed-in only after the fake saved a login, no extra agy process', st.state === 'signed-in' && calls().length === 2, st);

  // The "user" types into the first terminal.
  await host.call('terminal.write', { terminalId: `gemini-${ca.s.id}`, data: 'hello\r' });
  await until('typed echo', async () => (await host.call('terminal.open', { terminalId: `gemini-${ca.s.id}`, projectId: project.id, cwd: proj, cols: 100, rows: 30 })).replay.includes('FAKE-AGY-TYPED hello'), 10_000);
  const sessionA = await getSession(ca.s.id);
  const msgs = await host.call('session.messages', { id: ca.s.id });
  check('IDX recorded no messages for the terminal (it does not read it)', msgs.messages.length === 0, msgs.messages.length);
  check('the chat has a folder-and-time title', /Antigravity \d\d:\d\d$/.test(sessionA?.title ?? ''), sessionA?.title);

  await host.call('terminal.write', { terminalId: `gemini-${ca.s.id}`, data: 'bye\r' });
  await until('agy exited -> done', async () => (await getSession(ca.s.id))?.status === 'done', 15_000);
  check('an exited agy shows done', (await getSession(ca.s.id))?.status === 'done');
  const before = calls().length;
  check('nothing restarts agy by itself', await hold('agy stays stopped', () => calls().length === before, 1500));
  await host.call('session.resume', { id: ca.s.id });
  await until('resume run', () => calls().length === before + 1, 15_000);
  const resumed = calls().at(-1);
  check('Resume (on request) runs agy --conversation <id> in the same account home', resumed.args[0] === '--conversation' && resumed.home === a.folder, resumed);

  // IDX-734: the Mode menu's value is agy's launch flag.
  // A third account: the fake gives each home one fixed conversation id, and the host never gives one id to two chats.
  const c = await host.call('account.create', { kind: 'antigravity-google', label: 'Modes', config: { googleAccountType: 'personal' } });
  const modeChat = async (permissionMode, acct = c) => {
    const n = calls().length;
    const s2 = await host.call('session.create', { projectId: project.id, profileId: acct.id, kind: 'gemini', permissionMode });
    await until(`agy start in ${permissionMode}`, () => calls().length === n + 1, 30_000);
    return { s: s2, args: calls().at(-1).args };
  };
  const auto = await modeChat('auto');
  check('Auto starts agy with --mode auto', JSON.stringify(auto.args) === JSON.stringify(['--mode', 'auto']), auto.args);
  const byp = await modeChat('bypass');
  // IDX-1335 (security review finding 7): a terminal gives IDX no way to hold publish, spend or delete outside the project, so agy keeps asking.
  check('Bypass starts agy in its own ask mode, never with --dangerously-skip-permissions', JSON.stringify(byp.args) === JSON.stringify([]), byp.args);
  const d = await host.call('account.create', { kind: 'antigravity-google', label: 'Plan', config: { googleAccountType: 'personal' } });
  const plan = await modeChat('ask', d);
  // The fake records its conversation when the "user" types (as for the first chat); IDX reads that id to resume.
  await host.call('terminal.write', { terminalId: `gemini-${plan.s.id}`, data: 'hi\r' });
  await until('plan chat conversation id', async () => (await getSession(plan.s.id))?.providerSessionId?.startsWith('agy:'), 15_000);
  check('Ask first starts agy with no mode flag', plan.args.length === 0, plan.args);
  const running = calls().length;
  await host.call('session.setMode', { id: plan.s.id, mode: 'plan' });
  check('a mode change on a running chat starts nothing', await hold('mode change starts nothing', () => calls().length === running, 1500));
  check('the chat records the new mode for the next start', (await getSession(plan.s.id))?.permissionMode === 'plan');
  await host.call('terminal.write', { terminalId: `gemini-${plan.s.id}`, data: 'bye\r' });
  await until('plan chat exited', async () => (await getSession(plan.s.id))?.status === 'done', 15_000);
  await host.call('session.resume', { id: plan.s.id });
  await until('plan resume run', () => calls().length === running + 1, 15_000);
  const planResumed = calls().at(-1).args;
  check('Resume carries the changed mode: --conversation <id> --mode plan', planResumed[0] === '--conversation' && planResumed.slice(2).join(' ') === '--mode plan', planResumed);

  const refusal = await host.call('session.setAccount', { id: ca.s.id, profileId: b.id }).then(() => null, (e) => e.message);
  check('moving a chat to another Antigravity account is refused (no rotation)', typeof refusal === 'string' && /stays on its account/.test(refusal), refusal);
} catch (err) {
  log('FAILED', err.stack ?? err);
  process.exitCode = 1;
} finally {
  try { host?.close(); } catch { /* closed */ }
  await run?.close();
  const left = killLeftovers(DIR);
  if (left.length > 0) { console.error('FAIL leftover processes', left); process.exitCode = 1; }
  writeFileSync(join(OUT, 'agy-results.json'), JSON.stringify(list, null, 2));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `PASS ${list.length} checks` : `FAIL ${failed.length} of ${list.length} checks`);
  if (failed.length > 0) process.exitCode = 1;
  rmSync(DIR, { recursive: true, force: true });
}
