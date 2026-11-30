#!/usr/bin/env node
// New chat picks check: live, hidden, scratch. Run after `pnpm build`:
//
//   scripts/live/live-lock.sh newchatpicks pnpm live:newchatpicks [outDir]
//
// A hidden scratch IDX Dev with the REAL host and drivers on the fake Claude, Gemini, Grok and Cursor CLIs (scripts/live/fake-*.mjs).
// No real CLI, sign-in, network or user data. "A new chat starts exactly the CLI and mode the pickers show": for every New chat door
// (project row +, sidebar New chat with no project, ⌘N, Inbox Start a chat, the In chip moving a draft to a project or to No project)
// and every picker order (CLI then mode, mode then CLI, CLI changed after typing, Default model while the CLI remembers another),
// the chips read just before Send must equal what the host created (`session.list`: kind, account, mode, model), and the started
// chat's own chips must say the same. Exit 0 only when every check passes. Results (JSON) go to outDir.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, clickProjectNewChat, hostRpc, killLeftovers, launch, livePorts, log, openProject, rendererFor, results, skipIntro, sleep, until } from './lib.mjs';
import * as nav from './nav.mjs';
import { pickInTray } from './picker-dom.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-newchatpicks-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-newchatpicks-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
const install = (name, src) => {
  writeFileSync(join(BIN, name), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live', src), 'utf8').replace(/^#!.*\n/, '')}`);
  chmodSync(join(BIN, name), 0o755);
};
install('claude', 'fake-claude-sdk.mjs');
install('gemini', 'fake-gemini-acp.mjs');
install('grok', 'fake-grok.mjs');
install('cursor-agent', 'fake-cursor-acp.mjs');
const LOG = join(DIR, 'fake.jsonl');
writeFileSync(LOG, '');
const GROK_HOME = join(DIR, 'grok-home');
mkdirSync(GROK_HOME, { recursive: true });
writeFileSync(join(GROK_HOME, 'auth.json'), '{}'); // the host only stats this file
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_GEMINI_PATH: join(BIN, 'gemini'), IDX_GROK_PATH: join(BIN, 'grok'), IDX_CURSOR_PATH: join(BIN, 'cursor-agent'),
  GEMINI_API_KEY: 'fake-key-never-sent', GROK_HOME, FAKE_CLAUDE_LOG: LOG, FAKE_GEMINI_LOG: LOG, FAKE_GROK_LOG: LOG, FAKE_CURSOR_LOG: LOG, FAKE_CURSOR_HOME: join(DIR, 'cursor-home'),
  IDX_EMPTY_CHAT_IDLE_MS: '60000',
};
const MODE_LABEL = { ask: 'Ask first', 'accept-edits': 'Edits only', auto: 'Auto', plan: 'Plan only', bypass: 'Bypass', 'dont-ask': "Don't ask" };
const CLI_NAME = { claude: 'Claude', gemini: 'Gemini', grok: 'Grok', cursor: 'Cursor' };
const lc = (s) => String(s ?? '');

let run; let host; let M;
// ticket 1266: the agent chip is gone from the message box row; the model chip carries the agent in data-cli, and a rail account in the model tray picks another one.
const chip = (kind) => kind === 'profile'
  ? M.eval(`(() => { const c = document.querySelector('[data-picker=model]')?.getAttribute('data-cli'); return c ? (${JSON.stringify(CLI_NAME)}[c] ?? c) : null; })()`)
  : M.eval(`document.querySelector('[data-picker=${kind}]')?.getAttribute('aria-label') ?? document.querySelector('[data-picker=${kind}]')?.innerText ?? null`);
const pick = async (kind, re) => {
  await M.eval(`window.__idxMoreOpened = false; document.querySelector('[data-picker=${kind === 'profile' ? 'model' : kind}]')?.click()`);
  const ok = await until(`${kind} menu row ${re}`, () => M.eval(`(() => {
    const rows = () => [...document.querySelectorAll('[role^=menuitem], [role=option]')];
    if ((${pickInTray})(${JSON.stringify(re)})) return true; // ticket 1379: also narrows by an agent mark, then picks its first row
    if (!window.__idxMoreOpened) {
      const more = rows().find((e) => /^More modes/.test((e.innerText || '').trim()));
      if (more) { window.__idxMoreOpened = true; more.click(); }
    }
    return false;
  })()`), 6000).catch(() => false);
  await sleep(350);
  return ok;
};
// IDX-1433: the New chat "In:" row was replaced by the project button of the context strip (`data-strip=project`, composer/ContextStrip.tsx).
const pickIn = async (label) => {
  await M.eval(`(document.querySelector('[data-strip=project]') ?? document.querySelector('[data-testid=in-chip]'))?.click()`);
  const ok = await until(`In row ${label}`, () => M.eval(`(() => {
    const hit = [...document.querySelectorAll('[role^=menuitem], [role=option]')].find((e) => (e.innerText || '').trim().split('\\n')[0] === ${JSON.stringify(label)});
    if (hit) { hit.click(); return true; }
    return false;
  })()`), 6000).catch(() => false);
  if (!ok) log('In row menu rows', await M.eval(`JSON.stringify([...document.querySelectorAll('[role^=menuitem], [role=option]')].map((e) => (e.innerText || '').trim().split('\\n')[0]))`), await M.eval(`JSON.stringify({ inChip: !!document.querySelector('[data-testid=in-chip]'), homeIn: window.__idxTest.getState().homeIn, active: window.__idxTest.getState().activeProjectId })`));
  await sleep(600);
  return ok;
};
const composer = () => until('draft composer', () => M.eval(`!!document.querySelector('textarea[aria-label=Message]') && !!document.querySelector('[data-picker=model]')`), 10000);
const type = async (text) => {
  await M.eval(`document.querySelector('textarea[aria-label=Message]').focus()`);
  await M.send('Input.insertText', { text });
  await sleep(250);
};
/** What the person sees just before Send: the chip words and the draft they come from. */
const seen = async () => ({
  profile: await chip('profile'), mode: await chip('mode'), model: await chip('model'),
  draft: await M.eval(`(() => { const d = window.__idxTest.getState().draft; return { profileId: d.profileId, mode: d.mode, model: d.model }; })()`),
});
const all = async () => host.call('session.list', { includeArchived: true });
const providerOf = async (profileId) => (await host.call('profile.list', {})).find((p) => p.id === profileId)?.provider;

/** Sends what is in the box and compares the new session with what the chips showed. */
const sendAndCompare = async (name, want = {}) => {
  const before = new Set((await all()).map((s) => s.id));
  const shown = await seen();
  log(name, JSON.stringify(shown));
  if (want.cli) check(`${name}: the CLI chip shows ${want.cli}`, lc(shown.profile).includes(want.cli), shown.profile);
  if (want.mode) check(`${name}: the mode chip shows ${want.mode}`, lc(shown.mode).includes(want.mode), shown.mode);
  await M.eval(`document.querySelector('button[aria-label=Send]')?.click()`);
  const made = await until(`${name} session`, async () => (await all()).find((s) => !before.has(s.id)), 20000).catch(() => null);
  check(`${name}: one chat was started`, !!made);
  if (!made) return null;
  const projects = await host.call('project.list', {}).catch(() => []);
  const proj = projects.find((p) => p.id === made.projectId);
  const started = { kind: made.kind, profileId: made.profileId, mode: made.permissionMode, model: made.model ?? null, project: proj?.name ?? made.projectId, sandbox: proj?.kind === 'sandbox' };
  log(name, 'started', JSON.stringify(started));
  check(`${name}: started on the account the CLI chip showed`, started.profileId === shown.draft.profileId, { shown: shown.draft.profileId, started: started.profileId });
  check(`${name}: started the CLI the chip named (${CLI_NAME[started.kind] ?? started.kind})`, lc(shown.profile).includes(CLI_NAME[started.kind] ?? started.kind) && (await providerOf(shown.draft.profileId)) === started.kind, { chip: shown.profile, kind: started.kind });
  check(`${name}: started in the mode the chip showed (${MODE_LABEL[started.mode] ?? started.mode})`, started.mode === shown.draft.mode && lc(shown.mode).includes(MODE_LABEL[started.mode] ?? '\u0000'), { chip: shown.mode, started: started.mode });
  check(`${name}: started on the model the chip showed`, (started.model ?? null) === (shown.draft.model ?? null), { chip: shown.model, draft: shown.draft.model, started: started.model });
  if (want.text) {
    const said = await until(`${name} first message`, async () => {
      const { messages } = await host.call('session.messages', { id: made.id, limit: 20 });
      const u = messages.find((m) => m.role === 'user');
      return u ? u.parts.filter((p) => p.type === 'text').map((p) => p.text).join(' ') : null;
    }, 15000).catch(() => null);
    check(`${name}: the message sent is the one typed`, lc(said).includes(want.text), said);
  }
  if (want.project !== undefined) check(`${name}: started in ${want.project ?? 'no project'}`, want.project === null ? started.sandbox : started.project === want.project, started);
  // The started chat names the same CLI and mode in its own chips.
  await until(`${name} chat in front`, () => M.eval(`window.__idxTest.getState().activeSessionByProject[${JSON.stringify(made.projectId)}] === ${JSON.stringify(made.id)}`), 10000).catch(() => null);
  await sleep(500);
  const after = { mode: await chip('mode') };
  check(`${name}: the started chat shows the same mode`, lc(after.mode).includes(MODE_LABEL[started.mode] ?? '\u0000'), after);
  return { name, shown, started };
};
const report = [];
// NEWCHATPICKS_SHOTS=<dir>: pictures of the pickers just before Send and of the started chat (case E), 1440 and 2560, dark and light.
const SHOTS = process.env.NEWCHATPICKS_SHOTS;
const shots = async (stage) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const [w, h] of [[1440, 900], [2560, 1440]]) {
    await M.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    for (const t of ['dark', 'light']) {
      await M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}`);
      await sleep(350);
      const spill = await M.eval(`document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight`);
      check(`pictures: ${stage} ${t} ${w} has no page overflow`, !spill);
      await M.shot(join(SHOTS, `${stage}-${t}-${w}.png`));
    }
  }
  await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });
};

try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  await skipIntro(M);
  await until('dev hook', () => M.eval(`typeof window.__idxTest?.setState === 'function'`), 15000);
  await until('built-in accounts', async () => (await host.call('profile.list', {})).length >= 5 ? true : null, 8000);
  const path = join(DIR, 'projects', 'alpha');
  mkdirSync(path, { recursive: true });
  const alpha = await host.call('project.create', { path });
  await openProject(M, alpha.id);
  await sleep(800);

  // A. Project row New chat: CLI first, then mode.
  await clickProjectNewChat(M, alpha.id); await composer();
  await pick('profile', '^Grok'); await pick('mode', 'Plan only');
  await type('A: grok plan');
  report.push(await sendAndCompare('A project row +, CLI then mode', { text: 'A: grok plan', cli: 'Grok', mode: 'Plan only', project: 'alpha' }));

  // B. Same door: mode first, then CLI (each CLI keeps its own mode: the chip after the switch is the truth).
  await clickProjectNewChat(M, alpha.id); await composer();
  await pick('profile', '^Claude'); await pick('mode', 'Edits only'); await pick('profile', '^Gemini');
  await type('B: mode then cli');
  report.push(await sendAndCompare('B project row +, mode then CLI', { text: 'B: mode then cli', cli: 'Gemini', project: 'alpha' }));

  // C. Type first, then change the CLI and the mode.
  await clickProjectNewChat(M, alpha.id); await composer();
  await type('C: typed before the pick');
  await pick('profile', '^Claude'); await pick('mode', 'Plan only'); await pick('profile', '^Grok'); await pick('mode', 'Ask first');
  report.push(await sendAndCompare('C project row +, CLI changed after typing', { text: 'C: typed before the pick', cli: 'Grok', mode: 'Ask first', project: 'alpha' }));

  // D. Sidebar New chat. IDX-1433: it keeps the project in front (alpha), it no longer starts a chat with no project; the no-project draft is E and F below.
  await M.eval(`window.__idxTest.actions.openProjects()`); await sleep(600);
  await M.eval(`(() => { const b = [...document.querySelectorAll('nav[aria-label=Sidebar] button')].find((x) => /^New chat/.test((x.innerText || '').trim())); b?.click(); return !!b; })()`);
  await composer();
  await pick('profile', '^Grok'); await pick('mode', 'Plan only');
  await type('D: no project grok');
  report.push(await sendAndCompare('D sidebar New chat keeps the project', { text: 'D: no project grok', cli: 'Grok', mode: 'Plan only', project: 'alpha' }));

  // E. ⌘N (the New chat action) from Projects, CLI and mode picked, THEN the In chip moves the draft into alpha.
  await M.eval(`window.__idxTest.actions.openProjects()`); await sleep(600);
  await nav.newChat(M, null); await composer(); // IDX-1433: a New chat with no project (the In row exists only there; inside a project it is implied)
  await pick('profile', '^Gemini'); await pick('mode', 'Plan only');
  await type('E: picked then moved');
  const movedIn = await pickIn('alpha');
  check('E: the In chip moved the draft to alpha', movedIn && (await M.eval(`window.__idxTest.getState().activeProjectId`)) === alpha.id);
  await shots('picker-after-in-chip');
  report.push(await sendAndCompare('E ⌘N, picks, then In: alpha', { text: 'E: picked then moved', cli: 'Gemini', mode: 'Plan only', project: 'alpha' }));

  await shots('started-chat');
  // F. Inside alpha, picks, then the In chip moves the draft to No project.
  await nav.newChat(M, null); await composer(); // IDX-1433: the In row is hidden inside a project, so start from the no-project draft, move it into alpha, then back out
  await pickIn('alpha');
  await pick('profile', '^Grok'); await pick('mode', 'Plan only');
  await type('F: moved to no project');
  check('F: the In chip moved the draft to No project', await pickIn('No project'));
  report.push(await sendAndCompare('F project, picks, then In: No project', { text: 'F: moved to no project', cli: 'Grok', mode: 'Plan only', project: null }));

  // G. Inbox "Start a chat".
  await M.eval(`window.__idxTest.actions.openHome()`); await sleep(800);
  const inbox = await M.eval(`(() => { const b = document.querySelector('[data-testid=home-start-chat]'); b?.click(); return !!b; })()`);
  if (inbox) {
    await composer();
    await pick('profile', '^Claude'); await pick('mode', 'Plan only');
    await type('G: inbox start');
    report.push(await sendAndCompare('G Inbox Start a chat', { text: 'G: inbox start', cli: 'Claude', mode: 'Plan only' }));
  } else log('G: Inbox shows no Start a chat button while chats exist (not a door here)');

  // H. Default model while the CLI remembers another (a chat elsewhere started on a named model): the chip says Default, so must the chat.
  await host.call('session.create', { projectId: alpha.id, kind: 'claude', model: 'fake-large', permissionMode: 'ask', deferStart: true });
  await clickProjectNewChat(M, alpha.id); await composer();
  await pick('profile', '^Claude');
  // The chip on the CLI's own default (no model named): what the person sees when nothing was picked in this project.
  await M.eval(`window.__idxTest.setState((s) => ({ draft: { ...s.draft, model: null } }))`);
  // Claude names its default by the CLI's own label (the fake says "Fake default"); it must not name the remembered model.
  const defaultChip = await until('H default model chip', async () => { const c = lc(await chip('model')); return c && !/Fake Large/i.test(c) ? c : null; }, 4000).catch(() => null);
  check('H: the model chip shows the CLI default, not the remembered model', defaultChip !== null, await chip('model'));
  await type('H: default model');
  report.push(await sendAndCompare('H Default model chip with a remembered model', { text: 'H: default model', cli: 'Claude', project: 'alpha' }));
  writeFileSync(join(OUT, 'new-chat-picks.json'), JSON.stringify({ checks: list, report }, null, 2));
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  try { M?.close(); } catch { /* gone */ }
  try { host?.close(); } catch { /* gone */ }
  try { await run?.close(); } catch { /* gone */ }
  await sleep(500);
  const left = killLeftovers(DIR);
  check('teardown: nothing of this run outlives it', left.length === 0, left.map((r) => r.command.slice(0, 120)));
  rmSync(DIR, { recursive: true, force: true });
}
const failed = list.filter((c) => !c.ok);
for (const f of failed) log('FAIL', f.name ?? f.what ?? JSON.stringify(f).slice(0, 300));
log(`${list.length - failed.length}/${list.length} checks passed; results in ${OUT}`);
process.exit(failed.length === 0 ? 0 : 1);
