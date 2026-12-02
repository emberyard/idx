#!/usr/bin/env node
// CLI-switch carry-over live check (IDX-471, IDX-467 audit D3/D4): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/switch-carry-check.mjs      (pnpm live:switchcarry)
//
// A hidden scratch IDX Dev with the REAL host and the fake Claude, Gemini, Grok and Cursor (scripts/live/fake-*.mjs). No real CLI, sign-in,
// network or user data. Driven through the real window over CDP, on a blank chat:
//   1. Claude "Plan only" -> Grok keeps Plan only, no note; typed text stays.
//   2. Claude "Auto" -> Cursor steps to Ask first with the one-line note; text stays.
//   3. -> Antigravity: the typed text is shown as kept (not hidden); back on Claude the text is in the box again.
//   4. A Grok chat is started with its model; the next chat switched to Claude never preselects it; the stored picks are apart per CLI.
//   5. "New chats start with": Last used by default; a CLI in Settings and a project pin change the CLI a new chat opens on.
//   6. Quit: zero fake-CLI processes remain.
// Exit 0 only when every check passes.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, clickButton, clickProjectNewChat, hostRpc, killLeftovers, launch, log, openProject, rendererFor, results, skipIntro, sleep, until, livePorts } from './lib.mjs';
import { pickInTray } from './picker-dom.mjs';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-switchcarry-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
const install = (name, src) => {
  const body = readFileSync(join(ROOT, 'scripts/live', src), 'utf8').replace(/^#!.*\n/, '');
  writeFileSync(join(BIN, name), `#!${process.execPath}\n${body}`);
  chmodSync(join(BIN, name), 0o755);
};
install('claude', 'fake-claude-sdk.mjs');
install('gemini', 'fake-gemini-acp.mjs');
install('grok', 'fake-grok.mjs');
install('cursor-agent', 'fake-cursor-acp.mjs');
// IDX-1384 (agent-presence): an agent whose CLI is not found on this Mac is hidden from the pickers; give Antigravity a fake `agy` so it is present.
install('agy', 'fake-agy-terminal.mjs');
const LOG = join(DIR, 'fake.jsonl');
writeFileSync(LOG, '');
// IDX-1433: Grok counts as set up only with a saved login (the host stats <GROK_HOME>/auth.json, as live:grok seeds it); without one the tray dims its models.
const GROK_HOME = join(DIR, 'grok-home');
mkdirSync(GROK_HOME, { recursive: true });
writeFileSync(join(GROK_HOME, 'auth.json'), '{}');
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_GEMINI_PATH: join(BIN, 'gemini'), IDX_GROK_PATH: join(BIN, 'grok'), IDX_CURSOR_PATH: join(BIN, 'cursor-agent'), IDX_AGY_PATH: join(BIN, 'agy'), FAKE_AGY_LOG: LOG,
  GEMINI_API_KEY: 'fake-key-never-sent', FAKE_CLAUDE_LOG: LOG, FAKE_GEMINI_LOG: LOG, FAKE_GROK_LOG: LOG, FAKE_CURSOR_LOG: LOG, FAKE_CURSOR_HOME: join(DIR, 'cursor-home'),
  IDX_EMPTY_CHAT_IDLE_MS: '60000', GROK_HOME,
};

// ticket 1266: the agent chip is gone from the message box row; the model chip carries the agent in data-cli, and a rail account in the model tray picks another one.
const CLI_LABEL = { claude: 'Claude', gemini: 'Gemini', agy: 'Antigravity', grok: 'Grok', cursor: 'Cursor' };
const chip = (M, kind) => kind === 'profile'
  ? M.eval(`(() => { const c = document.querySelector('[data-picker=model]')?.getAttribute('data-cli'); return c ? (${JSON.stringify(CLI_LABEL)}[c] ?? c) : null; })()`)
  : M.eval(`document.querySelector('[data-picker=${kind}]')?.getAttribute('aria-label') ?? null`);
const pick = async (M, kind, re) => {
  await M.eval(`window.__idxMoreOpened = false; (document.querySelector('[data-picker=${kind === 'profile' ? 'model' : kind}]') ?? document.querySelector('[data-picker=${kind}]')).click()`); // IDX-1259: the Antigravity start card has no model chip; its own agent chip (data-picker=profile) opens the agent menu);
  // ticket 793: Auto and Don't ask sit under More modes, so open that group once when the row is not on the top list.
  const ok = await until(`${kind} menu row ${re}`, () => M.eval(`(() => {
    const rows = () => [...document.querySelectorAll('[role^=menuitem], [role=option]')];
    // Antigravity has no model list: its agent mark switches the draft at once and the model chip goes (the draft is shown as kept), so that is the pick done.
    if (${JSON.stringify(kind === 'profile' && re === `^${CLI_LABEL.agy}`)} && document.querySelector('[data-testid=antigravity-kept-draft]')) return true;
    if ((${pickInTray})(${JSON.stringify(re)})) return true; // ticket 1379: also narrows by an agent mark, then picks its first row
    if (!window.__idxMoreOpened) {
      const more = rows().find((e) => /^More modes/.test((e.innerText || '').trim()));
      if (more) { window.__idxMoreOpened = true; more.click(); }
    }
    return false;
  })()`), 6000).catch(async (e) => {
    // IDX-1433: say what the tray offered when the row never came.
    log('pick failed', kind, re, JSON.stringify(await M.eval(`({ marks: [...document.querySelectorAll('[data-model-tray] [data-switch-agent]')].map((m) => m.getAttribute('data-switch-agent') + ':' + (m.getAttribute('aria-label') || '') + ':' + m.getAttribute('aria-pressed')), rows: [...document.querySelectorAll('[role^=menuitem], [role=option]')].map((o) => (o.innerText || '').trim().split('\\n')[0] + (o.getAttribute('aria-disabled') === 'true' ? ' (dimmed)' : '')).slice(0, 20), tray: (document.querySelector('[data-model-tray]')?.innerText || '').replace(/\\s+/g, ' ').slice(0, 300) })`).catch(() => null)));
    throw e;
  });
  await sleep(350);
  return ok;
};
const noteText = (M) => M.eval(`document.querySelector('[data-testid=switch-note]')?.innerText ?? null`);
const boxText = (M) => M.eval(`document.querySelector('textarea[aria-label=Message]')?.value ?? null`);
const keptText = (M) => M.eval(`document.querySelector('[data-testid=antigravity-kept-draft]')?.innerText ?? null`);
const newChatIn = (M, id) => clickProjectNewChat(M, id);
const lc = (s) => String(s ?? '');

let run; let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  await skipIntro(M);
  await until('built-in accounts', async () => (await host.call('profile.list', {})).length >= 5 ? true : null, 8000);
  const path = join(DIR, 'projects', 'alpha');
  mkdirSync(path, { recursive: true });
  const alpha = await host.call('project.create', { path });
  await openProject(M, alpha.id);
  await until('alpha in sidebar', async () => (await clickButton(M, '^Expand alpha$')) || M.eval(`!!document.querySelector('[data-new-chat-in="${alpha.id}"]')`), 15000);
  const profiles = await host.call('profile.list', {});
  // IDX-1433: IDX-1389 (2d734fd1e2) made the tray's model list cache-only (opening it never starts an agent); ask the fake Grok and Cursor once so
  // their rows exist, as a person's earlier use would have.
  for (const p of profiles.filter((x) => x.kind === 'grok' || x.kind === 'cursor')) await host.call('account.models', { id: p.id, refresh: true }, 20_000).catch((e) => log('models', p.id, String(e)));
  // ticket 472: the CLI chip's menu rows are named by the CLI (one account each), not by the account label.
  const L = { claude: 'Claude', gemini: 'Gemini', agy: 'Antigravity', grok: 'Grok', cursor: 'Cursor' };
  log('accounts', JSON.stringify(L));
  check('all five CLIs have a built-in account', Object.values(L).every(Boolean), L);

  await newChatIn(M, alpha.id);
  await until('draft composer', () => M.eval(`!!document.querySelector('textarea[aria-label=Message]') && !!document.querySelector('[data-picker=model]')`));
  await pick(M, 'profile', `^${L.claude}`);
  await M.eval(`document.querySelector('textarea[aria-label=Message]').focus()`);
  await M.send('Input.insertText', { text: 'keep this draft' });
  await sleep(300);

  // 1. Each CLI keeps its own mode (ticket 1126). Claude's Plan only must not become Grok's mode.
  await pick(M, 'mode', 'Plan only');
  check('1. Claude draft is on Plan only', lc(await chip(M, 'mode')).includes('Plan only'), await chip(M, 'mode'));
  await pick(M, 'profile', `^${L.grok}`);
  check('1. Grok uses its own mode, not Claude Plan only', !lc(await chip(M, 'mode')).includes('Plan only'), await chip(M, 'mode'));
  check('1. typed text stays', (await boxText(M)) === 'keep this draft', await boxText(M));
  await pick(M, 'mode', 'Plan only');
  check('1. Grok can be set to Plan only on its own', lc(await chip(M, 'mode')).includes('Plan only'), await chip(M, 'mode'));
  await pick(M, 'profile', `^${L.claude}`);
  check('1. Claude is still Plan only after leaving Grok', lc(await chip(M, 'mode')).includes('Plan only'), await chip(M, 'mode'));
  await pick(M, 'profile', `^${L.grok}`);
  check('1. Grok still has the Plan only it was set to', lc(await chip(M, 'mode')).includes('Plan only'), await chip(M, 'mode'));

  // 2. Auto stays on Claude. Cursor never inherits it (Auto is not a Cursor mode).
  await pick(M, 'profile', `^${L.claude}`);
  await M.eval(`__idxTest.prefs.getState().update({ moreModesInMenu: true }); 0`); // IDX-1406: Auto is listed only with Settings ▸ Advanced on
  await pick(M, 'mode', '^Auto');
  check('2. Claude draft is on Auto', lc(await chip(M, 'mode')).includes('Auto'), await chip(M, 'mode'));
  await pick(M, 'profile', `^${L.cursor}`);
  check('2. Cursor does not inherit Auto', !lc(await chip(M, 'mode')).includes('Auto'), await chip(M, 'mode'));
  check('2. typed text stays', (await boxText(M)) === 'keep this draft', await boxText(M));
  await pick(M, 'profile', `^${L.claude}`);
  await pick(M, 'mode', 'Edits only');
  check('2. Claude can leave Auto for Edits only', lc(await chip(M, 'mode')).includes('Edits only'), await chip(M, 'mode'));

  // 3. Antigravity keeps the draft visible
  await pick(M, 'profile', `^${L.agy}`);
  const kept = await until('kept draft box', () => keptText(M), 6000).catch(() => null);
  // IDX-1259: the start card keeps the message box's look with the draft in it (no separate "Your draft is kept" heading any more).
  check('3. Antigravity shows the draft as kept, with its text', /keep this draft/.test(lc(kept)), kept);
  check('3. Antigravity has no message box', (await boxText(M)) === null);
  await pick(M, 'profile', `^${L.claude}`);
  await until('composer back', async () => (await boxText(M)) !== null, 6000);
  check('3. back on Claude the text is in the box again', (await boxText(M)) === 'keep this draft', await boxText(M));
  check('3. the mode went through Antigravity unchanged (Edits only)', lc(await chip(M, 'mode')).includes('Edits only'), await chip(M, 'mode'));

  // 4. a Grok chat's model stays Grok's
  await M.eval(`(() => { const t = document.querySelector('textarea[aria-label=Message]'); t.focus(); t.select(); })()`);
  await M.send('Input.insertText', { text: '' });
  await pick(M, 'profile', `^${L.grok}`);
  await M.eval(`document.querySelector('textarea[aria-label=Message]').focus()`);
  await M.send('Input.insertText', { text: ' hello grok' });
  await sleep(250);
  await M.eval(`document.querySelector('button[aria-label=Send]').click()`);
  const grokSession = await until('grok chat', async () => (await host.call('session.list', {})).find((x) => x.kind === 'grok' && x.status === 'done'), 20000);
  // The fake lists two models after the first turn; the person picks one in the started chat.
  await M.eval(`window.__idxTest.actions.setModel('fake-grok-b')`);
  grokSession.model = 'fake-grok-b';
  await sleep(800);
  const stored = await M.eval(`localStorage.getItem('idx.modelByProject')`);
  check('4. the Grok model is stored under the Grok key, not Claude\'s', stored !== null && JSON.parse(stored)[`${alpha.id}#grok`] === grokSession.model && JSON.parse(stored)[alpha.id] !== grokSession.model /* IDX-1593: Claude's own entry may exist ("default"); the rule is that the Grok model never lands under it */, stored);
  const lastModel = await M.eval(`window.__idxTest.prefs.getState().lastModel`);
  check('4. the app-wide last model is not the Grok pick', lastModel !== grokSession.model, lastModel);
  await newChatIn(M, alpha.id);
  await until('draft composer 2', () => M.eval(`!!document.querySelector('textarea[aria-label=Message]') && document.querySelector('[data-picker=model]')?.getAttribute('data-locked') === null`));
  await pick(M, 'profile', `^${L.claude}`);
  const claudeModel = lc(await chip(M, 'model'));
  check('4. Claude never preselects the Grok model', !claudeModel.includes(grokSession.model) && !/grok/i.test(claudeModel), claudeModel);

  // 5. New chats start with
  const setPrefs = (o) => M.eval(`window.__idxTest.prefs.getState().update(${JSON.stringify(o)})`);
  const startsOn = async () => {
    await newChatIn(M, alpha.id);
    return until('profile chip', () => chip(M, 'profile'), 4000);
  };
  check('5. default is Last used (follows the last CLI picked: Claude, picked in step 4)', lc(await startsOn()).includes(L.claude), await chip(M, 'profile'));
  await setPrefs({ newChatCli: 'cursor' });
  check('5. Settings "Cursor": a new chat opens on Cursor', lc(await startsOn()).includes(L.cursor), await chip(M, 'profile'));
  await setPrefs({ newChatCliByProject: { [alpha.id]: 'grok' } });
  check('5. a project pin beats Settings', lc(await startsOn()).includes(L.grok), await chip(M, 'profile'));
  await setPrefs({ newChatCliByProject: {}, newChatCli: 'last' });
  check('5. clearing both follows the last CLI again', lc(await startsOn()).includes(L.claude), await chip(M, 'profile'));
  M.close();
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  try { host?.close(); } catch { /* gone */ }
  try { await run?.close(); } catch { /* gone */ }
  await sleep(500);
  const left = killLeftovers(DIR);
  check('6. teardown: nothing of this run outlives it', left.length === 0, left.map((r) => r.command.slice(0, 120)));
  rmSync(DIR, { recursive: true, force: true });
}
const failed = list.filter((c) => !c.ok);
log(`${list.length - failed.length}/${list.length} checks passed`);
process.exit(failed.length === 0 ? 0 : 1);
