#!/usr/bin/env node
// Working rules check (IDX-547): live, hidden, scratch IDX Dev with the REAL Claude and Grok drivers on FAKE CLIs
// (scripts/live/fake-claude-sdk.mjs, fake-grok.mjs: never a login, never a model, never ~/.claude or ~/.grok).
//   pnpm build && scripts/live/live-lock.sh rules pnpm live:rules [outDir]
// Proves, with output from the fake CLIs:
//   1. Claude: the pack reaches the process as `appendSystemPrompt` in the SDK's initialize request; the first message carries nothing extra;
//   2. Grok: the pack is a hidden text block AHEAD of the first message only (fake-grok refuses a wrong prompt shape);
//   3. layers: a user edit, a per-project override and the master switch change what the next chat is handed;
//   4. rules.forChat reports the channel and exactly what was sent (the text behind "IDX rules: on (view)");
//   5. quit: no fake process remains.
//   IDX-662: the next message carries IDX's measured figures (hidden block, Claude and Grok), session.measured, the header total chip.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WORKING_RULES } from '../../packages/protocol/src/config.ts';
import { ROOT, hold, hostRpc, killLeftovers, launch, log, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-rules-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-rules-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();

const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
const GROK_HOME = join(DIR, 'grok-home');
mkdirSync(GROK_HOME, { recursive: true });
writeFileSync(join(GROK_HOME, 'auth.json'), '{}');
const install = (name, src) => {
  const body = readFileSync(join(ROOT, 'scripts/live', src), 'utf8').replace(/^#!.*\n/, '');
  writeFileSync(join(BIN, name), `#!${process.execPath}\n${body}`);
  chmodSync(join(BIN, name), 0o755);
};
install('claude', 'fake-claude-sdk.mjs');
install('grok', 'fake-grok.mjs');
const CLAUDE_LOG = join(DIR, 'fake-claude.jsonl');
const GROK_LOG = join(DIR, 'fake-grok.jsonl');
writeFileSync(CLAUDE_LOG, '');
writeFileSync(GROK_LOG, '');
const readLog = (f) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_GROK_PATH: join(BIN, 'grok'), GROK_HOME,
  FAKE_CLAUDE_LOG: CLAUDE_LOG, FAKE_GROK_LOG: GROK_LOG, FAKE_CLI_MB: '20', IDX_EMPTY_CHAT_IDLE_MS: '60000',
};
const procs = () => execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\n').filter((l) => l.includes(`${BIN}/`) && !l.includes('--version') && !l.includes('auth status') && !l.includes(' ps '));

let run;
let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));

  const proj = join(DIR, 'projects', 'alpha');
  mkdirSync(proj, { recursive: true });
  const project = await host.call('project.create', { path: proj });
  const grokProfile = (await host.call('profile.list', {})).find((p) => p.provider === 'grok');
  const done = (id) => until(`${id} done`, async () => ['done', 'idle'].includes((await host.call('session.list', {})).find((x) => x.id === id)?.status) && readLog(CLAUDE_LOG).concat(readLog(GROK_LOG)).some((e) => e.event === 'turn' || e.event === 'prompt'), 20000);

  // ---------- 1. Claude: system prompt ----------
  const c = await host.call('session.create', { projectId: project.id, kind: 'claude' });
  await host.call('session.send', { id: c.id, input: { text: 'hello claude' } });
  await until('claude turn', () => readLog(CLAUDE_LOG).some((e) => e.event === 'turn'), 20000);
  // The SDK sends the appended system prompt in the chat process's initialize request (the first initialize in the log is a model probe: take the one that has it).
  const inits = readLog(CLAUDE_LOG).filter((e) => e.event === 'control' && e.subtype === 'initialize');
  const appended = [inits.map((e) => e.appendSystemPrompt).filter(Boolean).at(-1) ?? []].flat().join('\n');
  // IDX's Automation guard note (when that switch is off) rides the same append, ahead of the pack.
  const pack = appended.includes('IDX working rules') ? appended.slice(appended.indexOf('IDX working rules')) : '';
  check('Claude: the chat process got appendSystemPrompt = the pack (header + Parallel thinking)', pack.startsWith('IDX working rules') && pack.includes('## Parallel thinking') && pack.includes('longest wait first'), { n: inits.length, raw: JSON.stringify(inits.map((e) => e.appendSystemPrompt).filter(Boolean)).slice(0, 200) });
  // IDX-1433: every rule in WORKING_RULES ships On now (all `defaultOn: true`), so the pack holds exactly the rules the config marks on; read it from the config, not a fixed list.
  check('Claude: exactly the default-on rules are in the pack (read from WORKING_RULES.rules)', WORKING_RULES.rules.every((r) => pack.includes(`## ${r.title}`) === (r.defaultOn === true)), WORKING_RULES.rules.map((r) => [r.id, r.defaultOn, pack.includes(`## ${r.title}`)]));
  check('Claude: the first message is exactly what was typed', readLog(CLAUDE_LOG).find((e) => e.event === 'turn')?.prompt === 'hello claude');
  const rc = await host.call('rules.forChat', { sessionId: c.id });
  check('Claude: rules.forChat = system-prompt channel, enabled, sent text equals the initialize field', rc.channel === 'system-prompt' && rc.enabled === true && rc.sent?.text === pack, { channel: rc.channel, enabled: rc.enabled, same: rc.sent?.text === pack });

  // ---------- 2. Grok: hidden first-turn block ----------
  const g = await host.call('session.create', { projectId: project.id, kind: 'grok', profileId: grokProfile?.id });
  const rg0 = await host.call('rules.forChat', { sessionId: g.id });
  check('Grok before the first message: first-turn channel, enabled, nothing sent yet, pending = the pack', rg0.channel === 'first-turn' && rg0.enabled && rg0.sent === undefined && rg0.pending === pack, { channel: rg0.channel, sent: rg0.sent });
  await host.call('session.send', { id: g.id, input: { text: 'hello grok' } });
  await until('grok first prompt', () => readLog(GROK_LOG).some((e) => e.event === 'prompt'), 20000);
  const p1 = readLog(GROK_LOG).filter((e) => e.event === 'prompt');
  check('Grok: session/prompt = [pack block, message block]', p1[0].blocks.length === 2 && p1[0].blocks[0].text.startsWith('IDX working rules') && p1[0].blocks[1].text === 'hello grok', p1[0].blocks.map((b) => b.text?.slice(0, 30)));
  check('Grok: the fake accepted the shape (no prompt_rejected)', !readLog(GROK_LOG).some((e) => e.event === 'prompt_rejected'));
  await until('grok done', async () => (await host.call('session.list', {})).find((x) => x.id === g.id)?.status === 'done', 20000);
  await host.call('session.send', { id: g.id, input: { text: 'second' } });
  await until('grok second prompt', () => readLog(GROK_LOG).filter((e) => e.event === 'prompt').length >= 2, 20000);
  // IDX-693: the first turn was a quick one (well under TURN_ACTUALS.measured.calibrationMinMs): the second message carries no measured
  // figures at all (nothing for the agent to narrate), and never the pack again. The long-turn line is covered by the host unit test.
  const p2 = readLog(GROK_LOG).filter((e) => e.event === 'prompt')[1].blocks;
  check('Grok: the pack is sent once; after a quick turn the second message goes alone', p2.length === 1 && p2[0].text === 'second', p2.map((b) => b.text?.slice(0, 40)));
  check('693 Grok: no "measured" or "actuals" text reached the agent after a quick turn', !JSON.stringify(p2).includes('measured') && !JSON.stringify(p2).includes('actuals'), p2.map((b) => b.text?.slice(0, 60)));
  const msgs = (await host.call('session.messages', { id: g.id })).messages.filter((m) => m.role === 'user');
  check('Grok: the chat shows only what was typed (no rules text in any user message)', msgs.length >= 1 && !JSON.stringify(msgs).includes('IDX working rules'), msgs.length);
  const rg1 = await host.call('rules.forChat', { sessionId: g.id });
  // IDX-1433: the fake Grok logs a block cut at 4000 characters (fake-grok.mjs `blocksOf`); the pack is longer now (11 rules on), so the sent text equals the first block up to that cut.
  check('Grok after: forChat.sent.text equals the first block (as far as the fake logs it)', !!rg1.sent?.text && rg1.sent.text.startsWith(p1[0].blocks[0].text) && p1[0].blocks[0].text.length === Math.min(4000, rg1.sent.text.length), { sentLen: rg1.sent?.text?.length, blockLen: p1[0].blocks[0].text.length });

  // ---------- 2b. IDX-662: measured actuals reach Claude too, and the chat header shows the chat's total ----------
  await until('claude idle', async () => ['done', 'idle'].includes((await host.call('session.list', {})).find((x) => x.id === c.id)?.status), 20000);
  await host.call('session.send', { id: c.id, input: { text: 'how long was that?' } });
  await until('claude second turn', () => readLog(CLAUDE_LOG).filter((e) => e.event === 'turn').length >= 2, 20000);
  const ct = readLog(CLAUDE_LOG).filter((e) => e.event === 'turn');
  check('662 Claude: the fake accepted the shape (hidden block ahead of the text, no prompt_rejected)', !readLog(CLAUDE_LOG).some((e) => e.event === 'prompt_rejected'));
  check('693 Claude: after a quick turn the second message carries no measured line, only the typed text', ct[1].prompt === 'how long was that?' && ct[1].measured === undefined, ct[1]);
  check('662 Claude: the first message carried no measured line', ct[0].measured === undefined);
  const cm = (await host.call('session.messages', { id: c.id })).messages.filter((m) => m.role === 'user');
  check('662 Claude: the chat shows only what was typed (no measured text in a user message)', cm.length === 2 && !JSON.stringify(cm).includes('measured') && !JSON.stringify(cm).includes('IDX timing'), cm.length);
  await until('claude idle again', async () => ['done', 'idle'].includes((await host.call('session.list', {})).find((x) => x.id === c.id)?.status), 20000);
  const meas = await host.call('session.measured', { id: c.id });
  check('662 session.measured: 2 turns, IDX clock, the CLI\'s own time beside it (fake reports 5 ms a turn)', meas.turns === 2 && meas.steps === 0 && meas.cliMs === 10 && meas.ms >= 0 && meas.costUsd === undefined, meas);

  // ---------- 3. layers ----------
  await host.call('settings.set', { workingRules: { 'capture-real-behaviour': { on: true }, 'parallel-thinking': { text: 'USER-EDIT parallel text' } } });
  const g2 = await host.call('session.create', { projectId: project.id, kind: 'grok', profileId: grokProfile?.id });
  await host.call('session.send', { id: g2.id, input: { text: 'layers' } });
  await until('grok layers prompt', () => readLog(GROK_LOG).filter((e) => e.event === 'prompt').length >= 3, 20000);
  const p3 = readLog(GROK_LOG).filter((e) => e.event === 'prompt')[2].blocks[0].text;
  check('user layer: edited text and an enabled suggestion rule are in the next chat', p3.includes('USER-EDIT parallel text') && p3.includes('## Capture real behaviour before building'), p3.slice(0, 120));
  const st = await host.call('rules.get', { projectId: project.id });
  check('rules.get (project scope) reports the user layer as the source', st.rules.find((r) => r.id === 'parallel-thinking')?.source === 'user' && st.rules.find((r) => r.id === 'capture-real-behaviour')?.on === true);
  await host.call('settings.set', { workingRulesByProject: { [project.id]: { 'parallel-thinking': { text: 'PROJECT-EDIT text' }, 'capture-real-behaviour': { on: false } } } });
  const g3 = await host.call('session.create', { projectId: project.id, kind: 'grok', profileId: grokProfile?.id });
  await host.call('session.send', { id: g3.id, input: { text: 'project' } });
  await until('grok project prompt', () => readLog(GROK_LOG).filter((e) => e.event === 'prompt').length >= 4, 20000);
  const p4 = readLog(GROK_LOG).filter((e) => e.event === 'prompt')[3].blocks[0].text;
  check('project layer beats the user layer: project text wins, the rule the project turned off is gone', p4.includes('PROJECT-EDIT text') && !p4.includes('USER-EDIT') && !p4.includes('## Capture real behaviour'), p4.slice(0, 120));
  await host.call('settings.set', { workingRulesEnabled: false });
  const g4 = await host.call('session.create', { projectId: project.id, kind: 'grok', profileId: grokProfile?.id });
  await host.call('session.send', { id: g4.id, input: { text: 'master off' } });
  await until('grok master-off prompt', () => readLog(GROK_LOG).filter((e) => e.event === 'prompt').length >= 5, 20000);
  check('master switch off: the message goes alone', readLog(GROK_LOG).filter((e) => e.event === 'prompt')[4].blocks.length === 1);
  const rOff = await host.call('rules.forChat', { sessionId: g4.id });
  check('master switch off: forChat says disabled with nothing sent', rOff.enabled === false && rOff.sent === undefined, rOff);
  await host.call('settings.set', { workingRulesEnabled: true, workingRules: {}, workingRulesByProject: {} });
  check('reset: emptying both layers returns the built-in pack', (await host.call('rules.get', {})).pack === pack);

  // ---------- 3b. ticket 509: layered defaults are finished (always on). labs.set off does not freeze them. project > user > built-in. ----------
  const HEAD = 'template:handoff.heading';
  await host.call('labs.set', { id: 'defaults.layered', state: 'off' });
  await host.call('defaults.set', { id: HEAD, text: 'STILL EDITABLE' });
  check('509 finished: a template can still be changed (labs.set off is a no-op)', (await host.call('defaults.texts', {}))[HEAD] === 'STILL EDITABLE');
  await host.call('defaults.set', { id: HEAD, text: 'USER HEADING' });
  await host.call('defaults.set', { projectId: project.id, id: HEAD, text: 'PROJECT HEADING' });
  const dp = (await host.call('defaults.get', { projectId: project.id })).items.find((i) => i.id === HEAD);
  const du = (await host.call('defaults.get', {})).items.find((i) => i.id === HEAD);
  check('509 project > user > built-in, each with its source', dp.source === 'project' && dp.text === 'PROJECT HEADING' && dp.inheritedText === 'USER HEADING' && du.source === 'user', { dp: dp.source, du: du.source });
  check('509 defaults.texts hands the project text to the hand-off', (await host.call('defaults.texts', { projectId: project.id }))[HEAD] === 'PROJECT HEADING');
  await host.call('defaults.set', { id: 'instruction:pack.header', text: 'MY HEADER (rules follow):' });
  check('509 the pack header layer reaches the composed pack', (await host.call('rules.get', {})).pack.startsWith('MY HEADER (rules follow):'));
  await host.call('defaults.set', { projectId: project.id, id: HEAD, text: null });
  await host.call('defaults.set', { id: HEAD, text: null });
  await host.call('defaults.set', { id: 'instruction:pack.header', text: null });
  check('509 reset: back to the built-in text and pack', (await host.call('rules.get', {})).pack === pack && (await host.call('defaults.get', {})).items.every((i) => i.source === 'built-in'));

  // ---------- 4. the screens: Settings > Working rules and the chat disclosure (1440, light and dark) ----------
  await host.call('settings.set', { workingRulesEnabled: true, workingRules: { 'verify-before-done': { on: true } }, workingRulesByProject: {} });
  const shot = async (name) => { const r = await M.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.data, 'base64')); };
  const theme = async (t) => { await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: t }] }); await M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}`); await sleep(300); };
  await M.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await until('projects loaded', () => M.eval(`!!window.__idxTest && !!window.__idxTest.getState().projects[${JSON.stringify(project.id)}]`), 30000);
  await M.eval(`(() => { const s = window.__idxTest; s.setState({ windowProjectIds: [${JSON.stringify(project.id)}] }); s.actions.openSettings('rules'); })()`);
  await until('rules row', () => M.eval(`!!document.querySelector('[data-settings-page] [data-list-toggle=working-rules]')`), 15000);
  await M.eval(`document.querySelector('[data-settings-page] [data-list-toggle=working-rules]').click()`); // ticket 1899: the rules sit behind one row
  await until('rules page', () => M.eval(`!!document.querySelector('[data-settings-page] [data-rule-id=parallel-thinking]')`), 15000);
  const page = await M.eval(`document.body.innerText`);
  check('Settings > Working rules lists the rules; every listed rule has its switch, and each is on where the config says defaultOn (all of them now)', ['parallel-thinking', 'wall-clock-first', 'capture-real-behaviour', 'verify-before-done', 'no-unverified-claims', 'expected-vs-actual', 'answer-every-question'].every((id) => page.includes(WORKING_RULES.rules.find((r) => r.id === id).title)) && (await M.eval(`(() => { const on = (id) => document.querySelector('[data-rule-id=' + id + '] input[type=checkbox]')?.checked; return [on('parallel-thinking'), on('wall-clock-first'), on('capture-real-behaviour'), on('verify-before-done'), on('no-unverified-claims'), on('expected-vs-actual'), on('answer-every-question')].join(); })()`)) === ['parallel-thinking', 'wall-clock-first', 'capture-real-behaviour', 'verify-before-done', 'no-unverified-claims', 'expected-vs-actual', 'answer-every-question'].map((id) => WORKING_RULES.rules.find((r) => r.id === id).defaultOn === true).join()); // IDX-1433: the two former "suggestions" ship On
  for (const t of ['light', 'dark']) { await theme(t); await shot(`settings-working-rules-${t}`); }
  await M.eval(`(() => { const s = window.__idxTest; s.setState({ view: 'chat', activeProjectId: ${JSON.stringify(project.id)}, activeSessionByProject: { ${JSON.stringify(project.id)}: ${JSON.stringify(g.id)} } }); })()`);
  // IDX-662: the one-row header no longer wears the chip. The same total is a row under More chat actions ▸ More; its hover text still has the turns and the last turn.
  await until('chat header', () => M.eval(`!!document.querySelector('button[aria-label="More chat actions"]')`), 15000);
  const chipNow = await until('measured row', async () => {
    await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await M.eval(`document.querySelector('button[aria-label="More chat actions"]')?.click()`);
    await until('chat menu', () => M.eval(`[...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].some((x) => x.innerText.trim().startsWith('All actions'))`), 2000).catch(() => false);
    await M.eval(`[...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((x) => x.innerText.trim().startsWith('All actions'))?.click()`);
    return until('worked row', () => M.eval(`(() => { const e = [...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((x) => /^Worked /.test((x.querySelector('[id$="-label"]')?.innerText || x.innerText).trim())); return e ? { text: (e.querySelector('[id$="-label"]')?.innerText || e.innerText).trim(), title: e.title || document.getElementById(e.id + '-desc')?.textContent || '' } : null; })()`), 2000).catch(() => null);
  }, 20000).catch(() => null);
  check('662 header menu "Worked Ns" with the per-chat total and last turn in its hover text', !!chipNow && /^Worked \d+s$/.test(chipNow.text) && /This chat, measured by IDX: \d+s, \d+ steps, .* over 2 replies\./.test(chipNow.title) && /Last reply: \d+s, \d+ step/.test(chipNow.title) && !/not measured/.test(chipNow.title.split('\n').slice(0, -1).join(' ')), chipNow);
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  const workRows = await M.eval(`[...document.querySelectorAll('[data-work-label]')].map((e) => e.innerText.trim())`);
  // DESIGN-V3 / IDX-1247 (#1144): a finished row may lead with "Worked for <time>" (one collapsed line per turn); ticket 755's clock-free row is superseded.
  check('755 each finished turn names its steps on one Worked line ("Worked for 1s · 1 step")', workRows.length >= 2 && workRows.every((t) => /^(?:Worked(?: for [^·]+)? · 1 step|Read 1 file · \d+s)$/.test(t)), workRows); // IDX-1433: the one-step row names its step ("Read 1 file · 0s")
  for (const t of ['light', 'dark']) { await theme(t); await shot(`chat-measured-${t}`); }
  // ticket 632 (H6): no rules icon in the chat header any more; the chat menu's "Working rules sent to this chat" row says on/off and opens the text.
  await until('chat header', () => M.eval(`!!document.querySelector('button[aria-label="More chat actions"]')`), 15000);
  check('chat header has no rules icon (it moved to the chat menu)', !(await M.eval(`!!document.querySelector('header[aria-label=Chat] [data-rules-disclosure]')`)));
  await M.eval(`document.querySelector('button[aria-label="More chat actions"]').click()`);
  await sleep(300);
  await M.eval(`[...document.querySelectorAll('[role=menu] [role=menuitem], [role=listbox] [role=option]')].find((x) => x.innerText.trim().startsWith('All actions'))?.click()`); await sleep(300);
  const row = await until('rules row', () => M.eval(`(() => { const r = [...document.querySelectorAll('[role=menu][aria-label=Chat] [role=menuitem], [role=listbox] [role=option]')].find((e) => e.innerText.trim().startsWith('Working rules sent to this chat')); return r ? r.innerText.replace(/\\s+/g, ' ') : null; })()`), 8000).catch(() => null);
  check('the chat menu ▸ More row says "IDX rules: on"', !!row && /IDX rules: on/.test(row), row);
  for (const t of ['light', 'dark']) { await theme(t); await shot(`chat-disclosure-menu-${t}`); }
  await M.eval(`[...document.querySelectorAll('[role=menu][aria-label=Chat] [role=menuitem], [role=listbox] [role=option]')].find((e) => e.innerText.trim().startsWith('Working rules sent to this chat'))?.click()`);
  await until('disclosure dialog', () => M.eval(`!!document.querySelector('[data-rules-text]')`), 8000);
  check('the dialog shows exactly the text the Grok fake received as the first block', (await M.eval(`document.querySelector('[data-rules-text]').innerText.trim()`)) === rg1.sent.text.trim());
  for (const t of ['light', 'dark']) { await theme(t); await shot(`chat-disclosure-dialog-${t}`); }
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);

  // ---------- 5. quit ----------
  await run.close();
  run = null;
  check('after quit no fake CLI process remains', await hold('no fake CLI', () => procs().length === 0, 1000), procs());
} catch (err) {
  log('FAILED', err.stack ?? err);
  process.exitCode = 1;
} finally {
  try { host?.close(); } catch { /* closed */ }
  await run?.close();
  const left = killLeftovers(DIR);
  if (left.length > 0) { console.error('FAIL leftover processes', left); process.exitCode = 1; }
  writeFileSync(join(OUT, 'rules-results.json'), JSON.stringify(list, null, 2));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `PASS ${list.length} checks` : `FAIL ${failed.length} of ${list.length} checks`);
  if (failed.length > 0) process.exitCode = 1;
  rmSync(DIR, { recursive: true, force: true });
}
