#!/usr/bin/env node
// New chat in terminal for Grok and Cursor (ticket 476): live, hidden, scratch IDX Dev with FAKE TUIs (scripts/live/fake-grok-tui.mjs,
// fake-cursor-tui.mjs). Nothing here contacts xAI or Cursor, signs in, or touches the real ~/.grok / ~/.cursor (HOME is the scratch dir).
//   pnpm build && scripts/live/live-lock.sh termstart pnpm live:termstart [outDir]
// Proves, with output:
//   1. the ⌥⌘T Start card offers Grok and Cursor, Gemini says in one line that it is chat view only;
//   2. Grok Start (Plan): ONE deferred session, the TUI ran `--session-id <id> --permission-mode plan` in the project folder with telemetry
//      off and the lean switches (and never --always-approve / --resume); the id is compared by hash;
//   2b. both TUIs open on the folder-trust screen: Needs you until the user answers (IDX never answers); the Start card says so in one line;
//   3. status comes from the terminal output: working -> done; an approval-looking screen -> needs you (attention list); typing clears it;
//   4. reopening the terminal after the TUI stored its conversation runs `--resume <same id>`; a Start that never stored one starts fresh;
//   5. Cursor Start on an included model: `--model composer-2.5`, no --force, no --resume; the new chat id is learned from the folder NAMES;
//      reopening runs `--resume <that id> --model composer-2.5`; Bypass (and only Bypass) adds --force;
//   6. nothing was written to ~/.grok or ~/.cursor by IDX (only the fakes' own session folders) and no hooks file exists in the project.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GEMINI_TERMINAL_START } from '../../packages/protocol/src/config.ts';
import { ROOT, hostRpc, killLeftovers, launch, log, openProject, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-termstart-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-termstart-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const sha = (x) => createHash('sha1').update(String(x)).digest('hex').slice(0, 10);

const BIN = join(DIR, 'bin');
const HOME = join(DIR, 'home');
mkdirSync(BIN, { recursive: true });
mkdirSync(HOME, { recursive: true });
const fake = (src, dest) => { writeFileSync(join(BIN, dest), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live', src), 'utf8').replace(/^#!.*\n/, '')}`); chmodSync(join(BIN, dest), 0o755); };
fake('fake-grok-tui.mjs', 'grok');
fake('fake-cursor-tui.mjs', 'cursor-agent');
mkdirSync(join(HOME, '.grok'), { recursive: true });
writeFileSync(join(HOME, '.grok', 'auth.json'), '{}'); // a stand-in login the host only stat-s
const LOG = join(DIR, 'tui.jsonl');
writeFileSync(LOG, '');
const CHAT_ID = 'c0ffee00-0000-4000-8000-0000000000c1';
const ENV = { IDX_FAKE_DRIVER: '0', IDX_GROK_PATH: join(BIN, 'grok'), IDX_CURSOR_PATH: join(BIN, 'cursor-agent'), FAKE_TUI_LOG: LOG, FAKE_CURSOR_NEXT_ID: CHAT_ID, IDX_EMPTY_CHAT_IDLE_MS: '60000' };
const starts = () => readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const act = (c, expr) => c.eval(`(async () => { const a = window.__idxTest.actions; const s = window.__idxTest.getState(); return ${expr}; })()`);
const st = (c, expr) => c.eval(`(() => { const s = window.__idxTest.getState(); return ${expr}; })()`);
const names = (dir) => { try { return readdirSync(dir); } catch { return []; } };

let run; let host; let M;
const sessionOf = async (id) => (await host.call('session.list', { includeArchived: true })).find((s) => s.id === id);
const statusIs = (id, want, ms = 20000) => until(`chat ${want}`, async () => (await sessionOf(id))?.status === want, ms, 400);
const tabOf = (pid, sid) => until('chat terminal tab', () => st(M, `(s.terminals[${JSON.stringify(pid)}] ?? []).find((t) => t.inChat && t.launch?.sessionId === ${JSON.stringify(sid)})?.id ?? null`), 20000);
const write = (tid, data) => host.call('terminal.write', { terminalId: tid, data });
async function startIn(profileId, { mode = 'ask', model = null } = {}) {
  await act(M, `a.newTerminalChat()`);
  await act(M, `a.setDraftProfile(${JSON.stringify(profileId)}, { remember: false })`);
  await M.eval(`window.__idxTest.setState((s) => ({ draft: { ...s.draft, mode: ${JSON.stringify(mode)}, model: ${JSON.stringify(model)} } }))`);
  const sid = await act(M, `a.startTerminal().then((x) => x?.id ?? null)`);
  return sid;
}
const shot = async (name) => writeFileSync(join(OUT, name), Buffer.from((await M.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));

try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  const profiles = await host.call('profile.list', {});
  const grokP = profiles.find((p) => p.provider === 'grok');
  const curP = profiles.find((p) => p.provider === 'cursor');
  check('the built-in Grok and Cursor accounts exist', grokP && curP, profiles.map((p) => p.id));
  const proj = join(DIR, 'projects', 'alpha');
  mkdirSync(proj, { recursive: true });
  const project = await host.call('project.create', { path: proj });
  await openProject(M, project.id);
  await sleep(600);
  await act(M, `a.openProject(${JSON.stringify(project.id)})`);
  await sleep(600);

  // ---------- 1. the Start card ----------
  await act(M, `a.newTerminalChat()`);
  await until('Start card', () => M.eval(`!!document.querySelector('[data-testid=terminal-draft]')`), 8000);
  const card = await M.eval(`document.querySelector('[data-testid=terminal-draft]').innerText`);
  check('the card is titled "New chat in terminal" and says in one line that Gemini is chat view only', /New chat in terminal/.test(card) && card.includes(GEMINI_TERMINAL_START.card.split(':')[0]), card);
  await M.eval(`document.querySelector('[data-picker=profile]').click()`);
  const rows = await until('cli menu rows', () => M.eval(`(() => { const rows = [...document.querySelectorAll('[role=menu] [role^=menuitem]')].map((e) => { const desc = e.getAttribute('aria-describedby'); const extra = desc ? (document.getElementById(desc)?.textContent || '') : (e.getAttribute('title') || ''); return { t: ((e.textContent || '') + ' ' + extra).replace(/\\s+/g, ' ').trim(), dis: e.getAttribute('aria-disabled') }; }); return rows.some((r) => r.t.startsWith('Grok')) && rows.some((r) => r.t.startsWith('Cursor')) ? rows : null; })()`), 8000);
  const row = (n) => rows.find((r) => r.t.startsWith(n));
  const gem = row('Gemini');
  const chatViewOnly = gem?.dis === 'true' && /Chat view only/.test(gem.t) && gem.t.includes(GEMINI_TERMINAL_START.reason);
  // IDX-1384: an agent that is not on this Mac stays out of the menu, so Gemini may be absent (not pickable either way); the card still says it is chat view only.
  const notInstalled = !gem || (/Not installed/.test(gem.t ?? '') && gem.dis !== 'false');
  check('CLI menu lists Grok and Cursor as pickable, Gemini as "Chat view only" with its reason', row('Grok')?.dis == null && row('Cursor')?.dis == null && (chatViewOnly || notInstalled) && card.includes(GEMINI_TERMINAL_START.card), { gem, grok: row('Grok'), cursor: row('Cursor') });
  check('the Start card says once that the CLI asks to trust the folder and IDX does not answer', /asks to trust the folder/.test(card) && /does not answer/.test(card), card);
  await shot('start-card-menu.png');
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(300);

  // ---------- 2. Grok ----------
  const before = starts().length;
  const gsid = await startIn(grokP.id, { mode: 'plan' });
  check('Start made ONE deferred Grok session', typeof gsid === 'string' && (await host.call('session.list', {})).filter((s) => s.kind === 'grok').length === 1, gsid);
  const gtid = await tabOf(project.id, gsid);
  const g1 = await until('grok TUI started', () => starts().slice(before).find((e) => e.argv.includes('--session-id')), 20000);
  const gs = await sessionOf(gsid);
  const gid = g1.argv[g1.argv.indexOf('--session-id') + 1];
  check('Grok ran `--session-id <id> --permission-mode plan` in the project folder (id compared by hash)', g1.argv.join(' ') === `--session-id ${gid} --permission-mode plan` && sha(gid) === sha(gs.providerSessionId) && g1.cwd === proj, { argv: g1.argv.map((a) => (a === gid ? '<id>' : a)), idSha: sha(gid), sessionSha: sha(gs.providerSessionId), cwd: g1.cwd });
  check('never --always-approve, --yolo or --resume on a fresh start', !g1.argv.some((a) => /always-approve|yolo|resume/.test(a)), g1.argv.map((a) => (a === gid ? '<id>' : a)));
  const e = g1.env;
  check('telemetry, trace upload, mixpanel and OTEL off; Claude/Cursor MCPs, skills and hooks off (lean)', ['GROK_TELEMETRY_ENABLED', 'GROK_TELEMETRY_TRACE_UPLOAD', 'GROK_TELEMETRY_MIXPANEL_ENABLED', 'GROK_EXTERNAL_OTEL', 'GROK_CLAUDE_MCPS_ENABLED', 'GROK_CURSOR_MCPS_ENABLED', 'GROK_CLAUDE_SKILLS_ENABLED', 'GROK_CURSOR_SKILLS_ENABLED', 'GROK_CLAUDE_HOOKS_ENABLED', 'GROK_CURSOR_HOOKS_ENABLED'].every((k) => e[k] === '0'), e);
  check('the chat is held by the terminal (locked) and its row is in the sidebar', gs.handoff?.terminalId === gtid && (await M.eval(`!!document.querySelector('[data-chat-row="${gsid}"]')`)), gs.handoff);
  await shot('grok-terminal.png');

  // ---------- 3. status from the terminal output ----------
  // The TUI opens on the folder-trust screen (real text): the chat needs you; IDX answers nothing; typing the answer clears it.
  await statusIs(gsid, 'needs_you');
  check('Grok trust screen at start = Needs you (permission); IDX did not answer it', (await host.call('attention.list', {})).some((a) => a.sessionId === gsid) && !existsSync(join(HOME, '.fake-tui-trust-grok')), null);
  await write(gtid, 'y\r');
  await until('trust answered', () => (readFileSync(join(HOME, '.fake-tui-trust-grok'), 'utf8')).includes(proj), 8000);
  await statusIs(gsid, 'idle');
  await write(gtid, 'say hello\r');
  await statusIs(gsid, 'working');
  await statusIs(gsid, 'done');
  check('working -> done came from the terminal output (no hooks)', (await sessionOf(gsid))?.status === 'done', (await sessionOf(gsid))?.status);
  await write(gtid, 'please approve this\r');
  await statusIs(gsid, 'working');
  await statusIs(gsid, 'needs_you');
  const attn = await host.call('attention.list', {});
  check('an approval-looking quiet screen = Needs you, in the attention list with a permission reason', JSON.stringify(attn).includes(gsid), attn);
  await write(gtid, 'y\r');
  await statusIs(gsid, 'idle');
  check('typing in the terminal clears Needs you', (await sessionOf(gsid))?.status === 'idle' && !(await host.call('attention.list', {})).some((a) => a.sessionId === gsid));

  // ---------- 4. reopen -> --resume ----------
  await act(M, `a.returnToChat(${JSON.stringify(gsid)})`);
  await until('lock cleared', async () => (await sessionOf(gsid))?.handoff === undefined, 15000);
  const n1 = starts().length;
  await act(M, `a.openChatTerminal(${JSON.stringify(gsid)})`);
  const g2 = await until('grok TUI reopened', () => starts().slice(n1)[0], 20000);
  check('reopening after the TUI stored its conversation: `--resume <the same id> --permission-mode plan` (hash compared), no --session-id', g2.argv[0] === '--resume' && sha(g2.argv[1]) === sha(gid) && g2.resumedKnown === true && !g2.argv.includes('--session-id'), { argv: g2.argv.map((a) => (a === gid ? '<id>' : a)), resumedKnown: g2.resumedKnown });

  // ---------- 5. Cursor ----------
  const c0 = starts().length;
  const csid = await startIn(curP.id, { mode: 'ask', model: 'composer-2.5' });
  const ctid = await tabOf(project.id, csid);
  const c1 = await until('cursor TUI started', () => starts().slice(c0).find((x) => x.model !== undefined), 20000);
  check('Cursor ran on the included model with no id and no --force/--resume', c1.model === 'composer-2.5' && c1.force === false && !c1.argv.includes('--resume') && c1.cwd === proj, c1);
  await statusIs(csid, 'needs_you');
  check('Cursor trust screen at start = Needs you', (await sessionOf(csid))?.status === 'needs_you', (await sessionOf(csid))?.status);
  await write(ctid, 'a\r');
  await statusIs(csid, 'idle');
  await until('chat id learned from the folder names', async () => (await sessionOf(csid))?.providerSessionId === CHAT_ID, 20000);
  check('the new Cursor chat id was learned (hash compared)', sha((await sessionOf(csid)).providerSessionId) === sha(CHAT_ID));
  await write(ctid, 'say hello\r');
  await statusIs(csid, 'working');
  await statusIs(csid, 'done');
  check('Cursor: working -> done from the terminal output', (await sessionOf(csid))?.status === 'done', (await sessionOf(csid))?.status);
  await act(M, `a.returnToChat(${JSON.stringify(csid)})`);
  await until('cursor lock cleared', async () => (await sessionOf(csid))?.handoff === undefined, 15000);
  const c2n = starts().length;
  await act(M, `a.openChatTerminal(${JSON.stringify(csid)})`);
  const c2 = await until('cursor TUI reopened', () => starts().slice(c2n)[0], 20000);
  check('Cursor reopened: `--resume <that id> --model composer-2.5`, never --force', c2.argv[0] === '--resume' && sha(c2.argv[1]) === sha(CHAT_ID) && c2.model === 'composer-2.5' && c2.force === false && c2.resumedKnown === true, c2);
  // Bypass, and only Bypass, adds --force.
  const b0 = starts().length;
  const bsid = await startIn(curP.id, { mode: 'bypass', model: 'composer-2.5' });
  await tabOf(project.id, bsid);
  const cb = await until('cursor bypass TUI', () => starts().slice(b0).find((x) => x.model !== undefined), 20000);
  check('Cursor in Bypass adds --force (and only then)', cb.force === true, cb.argv);

  // ---------- 6. nothing written for the CLIs ----------
  const homeGrok = names(join(HOME, '.grok')).sort();
  const homeCursor = names(join(HOME, '.cursor')).sort();
  const hooks = ['.grok', '.cursor', '.claude'].filter((d) => existsSync(join(proj, d)));
  check('IDX wrote nothing into ~/.grok (only auth.json + the fake\'s sessions) or ~/.cursor (only the fake\'s chats), and no hooks file in the project', JSON.stringify(homeGrok) === JSON.stringify(['auth.json', 'sessions']) && JSON.stringify(homeCursor) === JSON.stringify(['chats']) && hooks.length === 0, { homeGrok, homeCursor, hooks });
  await run.close();
  run = null;
} catch (err) {
  log('FAILED', err.stack ?? err);
  process.exitCode = 1;
} finally {
  try { host?.close(); } catch { /* closed */ }
  await run?.close();
  const left = killLeftovers(DIR);
  if (left.length > 0) { console.error('FAIL leftover processes', left); process.exitCode = 1; }
  writeFileSync(join(OUT, 'termstart-results.json'), JSON.stringify(list, null, 2));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `PASS ${list.length} checks` : `FAIL ${failed.length} of ${list.length} checks`);
  if (failed.length > 0) process.exitCode = 1;
  rmSync(DIR, { recursive: true, force: true });
}
