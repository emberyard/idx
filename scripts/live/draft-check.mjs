#!/usr/bin/env node
// New-chat draft check (ticket 166): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/draft-check.mjs [outDir]
//
// A hidden scratch IDX Dev with the REAL chat drivers pointed at fake CLIs (scripts/live/fake-claude-sdk.mjs and
// fake-gemini-acp.mjs, which log the model each request used). Driven through the real window over CDP; never the user's
// data, Keychain, CLIs or screen. "A new chat is a draft until the first send":
//   1. New chat in a project: nothing is created (no session in the host, no CLI process, no fake-CLI start).
//   2. The agent, model and mode chips change freely, several times; still nothing created.
//   3. Abandon (open another project): still nothing, in any list, on the host or as a process.
//   4. New chat again, choose Gemini + an early model + Plan, send: exactly ONE session with exactly those values, and
//      the fake Gemini saw session/set_model with that id; the turn footer data keeps the real and the requested model.
//   5. Gemini on Auto: the fake routes per turn; the usage keeps the REAL model and `requestedModel: auto`.
//   6. Claude with a picked model: the fake Claude was started with --model <that id> and answered as it.
//   5b/6b. (IDX-176) a started Gemini chat shows Auto, never another agent's remembered model; blank legacy chats are archived
//      with reason "empty" while chats with messages stay.
//   6a. (IDX-187) every reply has a visible footer (brief when the model repeats), the header summary lists models used,
//      and several chip changes between messages write one net "Model changed to" line (none when they end where they began).
//   7. Quit: zero fake-CLI processes remain.
// Exit 0 only when every check passes. Results (JSON) go to outDir.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, clickButton, hold, hostRpc, killLeftovers, launch, log, rendererFor, results, settled, sleep, until, openProject, livePorts } from './lib.mjs';
import { pickInTray } from './picker-dom.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-draft-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-draft-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();

// ---------- fake CLIs ----------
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
const CLAUDE_LOG = join(DIR, 'fake-claude.jsonl');
const GEMINI_LOG = join(DIR, 'fake-gemini.jsonl');
writeFileSync(CLAUDE_LOG, '');
writeFileSync(GEMINI_LOG, '');
const readLog = (f) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_GEMINI_PATH: join(BIN, 'gemini'),
  IDX_EMPTY_CHAT_IDLE_MS: '4000', IDX_CHAT_CHECK_INTERVAL_MS: '1000',
  GEMINI_API_KEY: 'fake-key-never-sent', FAKE_CLAUDE_LOG: CLAUDE_LOG, FAKE_GEMINI_LOG: GEMINI_LOG, FAKE_CLI_MB: '20',
};
/** Chat CLIs running now (a fake claude, or a fake gemini parent/child); a model-list probe is short and exits. */
const cliProcs = () => execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\n').filter((l) => l.includes(`${BIN}/`) && !l.includes('--version') && !l.includes('auth status') && !l.includes(' ps '));
const chatStarts = () => [...readLog(CLAUDE_LOG).filter((e) => e.event === 'start' && !(e.args ?? []).includes('--version')), ...readLog(GEMINI_LOG).filter((e) => e.event === 'start')];

// ---------- UI helpers ----------
// ticket 1266: the agent chip is gone from the message box row; the model chip carries the agent in data-cli, and a rail account in the model tray picks another one.
// The account name is read from the draft's chosen account (the chip no longer names it).
const chip = (M, kind) => kind === 'profile'
  ? M.eval(`(() => { const s = window.__idxTest.getState(); const p = (s.profiles ?? []).find((x) => x.id === s.draft.profileId); return p ? p.label : (document.querySelector('[data-picker=model]')?.getAttribute('data-cli') ?? null); })()`)
  : M.eval(`document.querySelector('[data-picker=${kind}]')?.getAttribute('aria-label') ?? null`);
const chipEnabled = (M, kind) => M.eval(`(() => { const b = document.querySelector('[data-picker=${kind === 'profile' ? 'model' : kind}]'); return !!b && !b.disabled; })()`);
/**
 * Opens a chip's menu and clicks the first row whose text matches `re`. For 'profile', `re` is the account (a profile.list row): ticket 1379
 * (#1335) removed the account rail, so its agent's mark narrows the model tray and that account's first model row picks it.
 */
async function pick(M, kind, re) {
  await M.eval(`document.querySelector('[data-picker=${kind === 'profile' ? 'model' : kind}]').click()`);
  const account = kind === 'profile' ? { id: re.id, agent: re.provider } : null;
  // IDX-1433: the tray lists "Recent" models first; a row that is not recent (the Default model) shows after "All models", so open that list when the row is not there yet.
  const ok = await until(`${kind} menu row ${account ? re.label : re}`, async () => (await M.eval(`(${pickInTray})(${JSON.stringify(account ? null : re)}, ${JSON.stringify(account)})`)) || (await M.eval(`(() => { document.querySelector('[data-model-tray] [data-switch-all]')?.click(); return false; })()`)), 6000);
  await sleep(250);
  return ok;
}
/** Ticket 1573: a new chat lists every agent; the rows under one agent's heading. */
const agentRows = (M, agent) => M.eval(`(async () => { document.querySelector('[data-picker=model]').click(); await new Promise((r) => setTimeout(r, 400)); const t = [...document.querySelectorAll('[data-model-tray] [role=group][aria-label^="${agent}"] [role=option]')].map((e) => e.innerText.replace(/\\s+/g, ' ')); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await new Promise((r) => setTimeout(r, 300)); return t; })()`);
const rows = (M, kind) => M.eval(`(async () => { document.querySelector('[data-picker=${kind === 'profile' ? 'model' : kind}]').click(); await new Promise((r) => setTimeout(r, 400)); const t = [...document.querySelectorAll('[role^=menuitem], [role=option]')].map((e) => e.innerText.replace(/\\s+/g, ' ')); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await new Promise((r) => setTimeout(r, 200)); return t; })()`);
async function sendText(M, text) {
  await M.eval(`document.querySelector('textarea[aria-label=Message]').focus()`);
  await M.send('Input.insertText', { text });
  await sleep(200);
  await M.eval(`document.querySelector('button[aria-label=Send]').click()`);
}
// ticket 790: the "New chat" text row exists only while the project has no chats. After that, the same action is the header +.
const newChatIn = (M, projectId) => M.eval(`(() => {
  const empty = document.querySelector('[data-new-chat-in="${projectId}"]');
  // IDX-1221 (#1100) / IDX-1259 (#1137): the project-in-front header lost its +; the sidebar's one New chat button starts a chat there.
  const plus = document.querySelector('[data-this-project-row] [data-row-new-chat]') ?? document.querySelector('[data-testid=sidebar-new-chat]');
  const b = empty ?? plus;
  if (b) b.click();
  return !!b;
})()`);

let run;
let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  // IDX-764: Simpler stays on. Usage is the Worked row title; showTurnUsage does not bring the old token line back.
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  // ticket 632: the token line under answers is off by default and this suite reads it, so it starts with that setting on (the page reloads once to read it).
  await M.eval(`(() => { const p = JSON.parse(localStorage.getItem('idx.prefs') || '{}'); p.showTurnUsage = true; localStorage.setItem('idx.prefs', JSON.stringify(p)); })()`);
  await M.send('Page.reload');
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  const probeSeen = await until('a model probe', () => cliProcs().length > 0 ? true : null, 2500).catch(() => false);
  if (probeSeen) await until('model probes exited', () => cliProcs().length === 0 ? true : null, 8000);
  else await hold('no model probe left', () => cliProcs().length === 0, 1500);

  const mk = async (name) => { const path = join(DIR, 'projects', name); mkdirSync(path, { recursive: true }); const p = await host.call('project.create', { path }); await openProject(M, p.id); return p; };
  const alpha = await mk('alpha');
  const beta = await mk('beta');
  const profiles = await host.call('profile.list', {});
  const claudeAcct = profiles.find((p) => p.provider === 'claude');
  const geminiAcct = profiles.find((p) => p.provider === 'gemini' && !String(p.kind ?? '').startsWith('antigravity'));
  log('accounts', claudeAcct?.label, geminiAcct?.label);
  const allSessions = async () => (await host.call('session.list', { includeArchived: true })).filter((s) => s.kind !== 'shell');
  const baseStarts = chatStarts().length;

  await until('alpha in sidebar', async () => (await clickButton(M, '^Expand alpha$')) || M.eval(`!!document.querySelector('[data-new-chat-in="${alpha.id}"]')`), 10000);
  await until('alpha new chat', () => M.eval(`!!document.querySelector('[data-new-chat-in="${alpha.id}"]')`), 4000);

  // ---------- 1. New chat = a draft ----------
  check('New chat: the sidebar button exists', await newChatIn(M, alpha.id));
  await until('draft composer', () => M.eval(`!!document.querySelector('textarea[aria-label=Message]') && !!document.querySelector('[data-picker=model]')`));
  check('draft: no session on the host', await hold('draft creates nothing', async () => (await allSessions()).length === 0, 1500), await allSessions());
  check('draft: no chat CLI process and no fake-CLI start', cliProcs().length === 0 && chatStarts().length === baseStarts, { procs: cliProcs(), starts: chatStarts().length - baseStarts });
  check('draft: account, model and mode chips are all editable', (await chipEnabled(M, 'profile')) && (await chipEnabled(M, 'model')) && (await chipEnabled(M, 'mode')), await Promise.all(['profile', 'model', 'mode'].map((k) => chip(M, k))));

  // ---------- 2. edit the chips several times ----------
  const labels = [];
  const note = async (what) => labels.push({ what, profile: await chip(M, 'profile'), model: await chip(M, 'model'), mode: await chip(M, 'mode') });
  await note('start');
  await pick(M, 'profile', geminiAcct);
  await note('→ Gemini');
  const geminiRows = await agentRows(M, 'Gemini');
  check('draft → Gemini: the model list is Gemini\'s (Default model + early), none of Claude\'s, and the old Auto row is gone', geminiRows.some((r) => /^Default model/.test(r)) && !geminiRows.some((r) => /^Auto\b/.test(r)) && !geminiRows.some((r) => /Fake Large/.test(r)), geminiRows);
  await pick(M, 'mode', 'Plan');
  await note('→ Plan');
  await pick(M, 'profile', claudeAcct);
  await note('→ Claude');
  const claudeRows = await agentRows(M, 'Claude');
  check('draft → Claude: the model list is Claude\'s, none of Gemini\'s', claudeRows.length > 0 && !claudeRows.some((r) => /gemini/i.test(r)), claudeRows);
  await pick(M, 'profile', geminiAcct);
  await pick(M, 'mode', 'Ask');
  await note('→ Gemini again');
  check('draft: chips follow every switch (no blank or stale chip)', labels.every((l) => l.profile && l.model && l.mode) && labels[2].mode !== labels[0].mode, labels);
  check('draft after several switches: still nothing created', (await allSessions()).length === 0 && cliProcs().length === 0 && chatStarts().length === baseStarts);

  // ---------- 3. abandon ----------
  await clickButton(M, '^Expand beta$');
  await until('beta new chat', () => M.eval(`!!document.querySelector('[data-new-chat-in="${beta.id}"]')`), 4000);
  check('abandon: New chat in another project, then back', (await newChatIn(M, beta.id)) && (await until('back on alpha', () => M.eval(`!!document.querySelector('[data-new-chat-in="${alpha.id}"]')`), 4000).catch(() => false)) && (await newChatIn(M, alpha.id)));
  check('abandon: nothing on the host, no process, no fake-CLI start', await hold('abandon creates nothing', async () => (await allSessions()).length === 0 && cliProcs().length === 0 && chatStarts().length === baseStarts, 1500), { sessions: await allSessions() });
  check('abandon: the sidebar lists no chat rows', await M.eval(`document.querySelectorAll('[data-chat-row]').length === 0`));

  // ---------- 4. Gemini + an early model + Plan, then send ----------
  const lastGeminiProfile = await chip(M, 'profile');
  check('New chat again starts from the last choice here (Gemini)', new RegExp(geminiAcct.label).test(lastGeminiProfile ?? ''), lastGeminiProfile);
  await pick(M, 'model', 'Early');
  await pick(M, 'mode', 'Plan');
  const chipsBefore = { profile: await chip(M, 'profile'), model: await chip(M, 'model'), mode: await chip(M, 'mode') };
  await sendText(M, 'hello early');
  const s1 = await until('one session', async () => { const l = await allSessions(); return l.length === 1 ? l[0] : null; }, 15000);
  const early = (await host.call('session.get', { id: s1.id }).catch(() => s1));
  const setModel = await until('fake gemini set_model', () => readLog(GEMINI_LOG).find((e) => e.event === 'set_model'), 10000);
  check('send: exactly one session, Gemini, with the chips\' model and mode', s1.kind === 'gemini' && s1.permissionMode === 'plan' && !!early.model && early.model !== 'auto', { s1, chipsBefore });
  check('send: the fake Gemini server saw the chip\'s model in session/set_model', setModel.modelId === early.model, { saw: setModel.modelId, chip: early.model });
  await until('gemini turn', () => readLog(GEMINI_LOG).find((e) => e.event === 'turn'), 10000);
  const t1 = readLog(GEMINI_LOG).find((e) => e.event === 'turn');
  check('send: the turn ran on the chip\'s model', t1.requested === early.model && t1.ran === early.model, t1);
  await sleep(600);
  const usage1 = (await host.call('session.messages', { id: s1.id })).messages.flatMap((m) => m.parts).find((p) => p.type === 'usage');
  check('usage keeps the real model and the requested one', usage1?.model === early.model && usage1?.requestedModel === early.model, usage1);
  check('the sidebar row appears only now, titled by the first message', await until('row', () => M.eval(`[...document.querySelectorAll('[data-chat-row]')].some((e) => /hello early/i.test(e.innerText))`), 8000).catch(() => false));

  // ---------- 5. Gemini on Auto ----------
  check('New chat (Gemini, Default model): empty-project text row is gone once a chat exists; the header + starts the next one', (await M.eval(`!document.querySelector('[data-new-chat-in="${alpha.id}"]')`)) && await newChatIn(M, alpha.id));
  await sleep(700);
  await pick(M, 'model', '^Default model');
  await sendText(M, 'hello auto');
  const s2 = await until('second session', async () => (await allSessions()).find((s) => s.id !== s1.id), 15000);
  await until('auto turn', () => readLog(GEMINI_LOG).filter((e) => e.event === 'turn').length >= 2, 10000);
  const t2 = readLog(GEMINI_LOG).filter((e) => e.event === 'turn')[1];
  await sleep(600);
  const usage2 = (await host.call('session.messages', { id: s2.id })).messages.flatMap((m) => m.parts).find((p) => p.type === 'usage');
  check('Auto: the fake routed it and IDX stored the REAL model with requested=auto', t2.requested === 'auto' && usage2?.model === t2.ran && usage2?.requestedModel === 'auto' && t2.ran !== 'auto', { t2, usage2 });
  // The token line under answers is gone. The Worked row hover names the model that ran. "Auto →" only when the usage row carries a Gemini profile.
  check('Auto: the stored turn names the model that ran (the token line under answers is gone)', usage2?.model === t2.ran && usage2?.requestedModel === 'auto', { model: usage2?.model, requested: usage2?.requestedModel });

  // ---------- 5b. ticket 176: a started Gemini chat never shows the other agent's remembered model ----------
  check('New chat (Claude pick remembered, then Gemini without picking a model)', await newChatIn(M, alpha.id));
  await sleep(700);
  await pick(M, 'profile', claudeAcct);
  await pick(M, 'model', 'Fake Large'); // Claude's remembered model in this project
  await pick(M, 'profile', geminiAcct);
  const draftChip = await chip(M, 'model');
  await sendText(M, 'hello gemini no model');
  const s2b = await until('session without a model', async () => (await allSessions()).find((s) => ![s1.id, s2.id].includes(s.id) && s.kind === 'gemini'), 15000);
  await sleep(800);
  const startedChip = await chip(M, 'model');
  // ticket 1573: Gemini has one account, so picking its Default row in the one list is how the agent is chosen (no agent mark to click); the intent (ticket 176) is unchanged: the draft and the started chat both show Gemini's own model (its Default, which may read as the agent's name until a turn names the model), and Claude's "Fake Large" never leaks across.
  check('draft switched to Gemini shows a Gemini model, and so does the started chat (never Auto, Claude\'s "Fake Large" or a raw alias)', /^Model: (Gemini|fake-gemini)/.test(draftChip ?? '') && /^Model: (Gemini|fake-gemini)/.test(startedChip ?? '') && /^(auto|fake-gemini)/.test(s2b.model ?? '') && !/Auto|Fake Large/.test(draftChip ?? '') && !/Auto|Fake Large/.test(startedChip ?? ''), { draftChip, startedChip, model: s2b.model });
  const fixedCli = await M.eval(`(() => { const chip = document.querySelector('[data-picker=profile]'); const mark = document.querySelector('[data-cli-mark]'); return { chip: chip ? chip.getAttribute('aria-label') : null, mark: mark ? (mark.getAttribute('aria-label') || mark.textContent || '') : '' }; })()`);
  check('started chat: the CLI is fixed (no composer CLI chip; the header names Gemini), model and mode chips stay editable', fixedCli.chip === null && /Gemini/.test(fixedCli.mark) && (await chipEnabled(M, 'model')) && (await chipEnabled(M, 'mode')), fixedCli);

  // ---------- 6. Claude with a picked model ----------
  check('New chat (Claude)', await newChatIn(M, alpha.id));
  await sleep(700);
  await pick(M, 'profile', claudeAcct);
  await pick(M, 'model', 'Fake Large');
  await pick(M, 'mode', 'Plan'); // IDX-330: a new chat starts in the mode last used with THAT agent; Claude's Plan is picked here, not carried over from Gemini
  const claudeChip = await chip(M, 'model');
  await sendText(M, 'hello claude');
  const s3 = await until('third session', async () => (await allSessions()).find((s) => ![s1.id, s2.id, s2b.id].includes(s.id)), 15000);
  await until('claude turn', () => readLog(CLAUDE_LOG).find((e) => e.event === 'turn'), 10000);
  // The chat's CLI (the startup probe is the one without --permission-mode) got the chip's model and mode as flags.
  const start = readLog(CLAUDE_LOG).find((e) => e.event === 'start' && (e.args ?? []).some((a) => a.startsWith('--permission-mode')));
  const argv = start?.args ?? [];
  check('Claude: the fake CLI was started with the chip\'s model and mode', argv.includes('--model=fake-large') && argv.includes('--permission-mode=plan'), { argv, claudeChip });
  const answered = readLog(CLAUDE_LOG).find((e) => e.event === 'turn' && e.model);
  check('Claude: the turn was answered by the chip\'s model', answered?.model === 'fake-large', answered);
  check('Claude: kind is what the chips said', s3.kind === 'claude' && s3.model === 'fake-large', s3);
  check('exactly four sessions in the end (nothing from the abandoned drafts)', (await allSessions()).length === 4, (await allSessions()).map((s) => s.title));

  // ---------- 6a. ticket 187: footers on every reply, models-used summary, ONE net "Model changed to" line ----------
  await M.eval(`(() => { const b = document.querySelector('[data-chat-row="${s2.id}"] > button'); if (b) b.click(); return !!b; })()`);
  // Token line under answers is gone. A text-only turn has no Worked row; the usage stays on the stored turn and in the Model menu.
  await until('auto chat open', async () => /hello auto/i.test(await M.eval('document.body.innerText')), 8000);
  check('footer: no token line under the answer; the stored turn still has in and out', (await M.eval(`document.querySelectorAll('[data-testid=answer-usage]').length === 0`)) && (usage2?.inputTokens ?? 0) > 0 && (usage2?.outputTokens ?? 0) > 0, { in: usage2?.inputTokens, out: usage2?.outputTokens });
  await M.eval(`document.querySelector('[data-picker=model]').click()`); // IDX-230 (#123): the header chip is gone; "Used in this chat" is the end of the composer's Model menu
  // IDX-1433: the one model picker (a tray, `[data-model-tray]`) lists the models used in the chat in its `[data-used-models]` block (IDX-1388) once the list is expanded (All models), not a [role=menu].
  const summary = await until('models summary', () => M.eval(`(() => { document.querySelector('[data-model-tray] [data-switch-all]')?.click(); const m = document.querySelector('[data-model-tray] [data-used-models]'); return m ? m.innerText.replace(/\\s+/g, ' ') : null; })()`), 4000);
  check('Model menu lists the models used in this chat with replies, time and tokens', /fake-gemini-flash · 1 reply/i.test(summary), summary);
  await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); // IDX-311: a real Esc key (the menu listens for keys on itself), as a person would press it
  await until('model menu closed', () => M.eval(`!document.querySelector('[data-model-tray]')`), 4000);
  await sleep(300);
  const switched = () => M.eval(`(document.body.innerText.match(/Model changed to /g) || []).length`);
  await pick(M, 'model', 'fake-gemini-pro'); await pick(M, 'model', 'fake-gemini-flash'); await pick(M, 'model', '^Default model'); // ends where it began
  const turns = () => readLog(GEMINI_LOG).filter((e) => e.event === 'turn').length;
  const beforeSecond = turns();
  await sendText(M, 'second message');
  await until('second reply', async () => turns() > beforeSecond && /second message/i.test(await M.eval('document.body.innerText')), 15000);
  check('three chip changes that end on Auto: no "Model changed to" line at all', (await switched()) === 0, await switched());
  const usageSecond = (await host.call('session.messages', { id: s2.id })).messages.flatMap((m) => m.parts).filter((p) => p.type === 'usage');
  check('same model twice: the second turn still stores its usage (no token line under the answer)', usageSecond.length >= 2 && (usageSecond[1]?.outputTokens ?? 0) > 0 && (await M.eval(`document.querySelectorAll('[data-testid=answer-usage]').length === 0`)), usageSecond.map((u) => u.outputTokens));
  await pick(M, 'model', 'fake-gemini-pro'); await pick(M, 'model', 'fake-gemini-flash'); await pick(M, 'model', 'fake-gemini-pro');
  check('...and nothing is written while only the chips change', (await switched()) === 0);
  const beforeThird = turns();
  await sendText(M, 'third message');
  await until('third reply', async () => turns() > beforeThird && /third message/i.test(await M.eval('document.body.innerText')), 15000);
  check('then exactly ONE "Model changed to" line, with the next message', (await switched()) === 1, await M.eval(`document.body.innerText.match(/Model changed to [^\\n]*/g)`));

  // ---------- 6b. ticket 176: legacy blank chats are archived, reversibly, with the reason; talked-in chats stay ----------
  await host.call('settings.set', { tidyEmptyChats: true }); // IDX-192: the ongoing sweep is off by default; this check needs it ON
  const blanks = [];
  for (let i = 0; i < 2; i++) blanks.push(await host.call('session.create', { projectId: beta.id, kind: 'claude', profileId: claudeAcct.id }));
  const archived = await until('blank chats archived', async () => {
    const all = await host.call('session.list', { includeArchived: true });
    const mine = all.filter((s) => blanks.some((b) => b.id === s.id));
    return mine.length === 2 && mine.every((s) => s.archived) ? mine : null;
  }, 30000);
  check('empty chats (zero messages, idle) are archived with reason "empty"', archived.every((s) => s.archivedReason === 'empty'), archived.map((s) => s.archivedReason));
  const live = (await allSessions()).filter((s) => !s.archived);
  check('chats that have messages are never swept', live.length === 4, live.map((s) => s.title));
  await M.shot(join(OUT, 'draft-check-final.png'));
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  try { host?.close(); } catch { /* gone */ }
  if (run) await run.close().catch(() => {});
  await settled(run);
  const left = killLeftovers(DIR);
  check('quit: no fake-CLI process left behind', left.length === 0, left.map((r) => r.command.slice(0, 120)));
  writeFileSync(join(OUT, 'draft-check-results.json'), JSON.stringify({ list }, null, 2));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} FAILED of ${list.length}`);
  process.exit(failed.length === 0 ? 0 : 1);
}
