#!/usr/bin/env node
// Cursor adapter live check (IDX-459): run before a release that touches the Cursor driver, accounts or the provider picker.
//
//   node scripts/live/cursor-check.mjs      (pnpm live:cursor)
//
// Hidden scratch IDX Dev with the REAL host and the REAL CursorAcpDriver, pointed at scripts/live/fake-cursor-acp.mjs (the
// output formats of the real cursor-agent 2026.01.23, captured live; see the script header). NO real Cursor, sign-in, network,
// Keychain or user data; the scratch HOME is empty. Drives the host over JSON-RPC, then reads the real window's account picker:
//   - the built-in "Cursor" account exists; cursor.check finds the fake, reads its version, says signed in (no login ran)
//   - a Cursor chat never runs Claude; it starts, switches the billed default model to an included one, streams a reply
//   - Ask: an approval card; allow answers allow-once; Always is remembered by IDX and still answered once
//   - Bypass answers by itself (no card), and never passes --force
//   - Stop cancels a running turn; the chat answers again afterwards
//   - the CLI is stopped and the chat resumes with --resume <same id>: the earlier turn reaches Cursor
//   - signed out: a plain "run `cursor-agent login`" failure, and no login is ever attempted
//   - an account with only billed models starts but refuses to send
//   - IDX-515: the cursor-agent 2026.10.22 shape (fake with FAKE_CURSOR_SHAPE=new): full option-suffixed ids, no switch when the included model already runs,
//     Plan live via session/set_mode, a model pick via session/set_config_option
//   - IDX-532: the model list is preloaded by a promptless probe (initialize + session/new in an empty folder, process killed): account.models answers the real
//     list before any chat exists, with no prompt, no switch, no chat created
//   - the window lists the Cursor account and a Cursor chat shows "CLI: Cursor" in its composer
// Exit 0 only when every check passes.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, clickButton, hold, hostRpc, killLeftovers, launch, log, openProject, rendererFor, results, sleep, until, livePorts } from './lib.mjs';
import { CLI_MARK, MODEL_SWITCHER } from '../../packages/protocol/src/config.ts';
// ticket 1379: a not-set-up agent's state is its rail mark's hover tooltip, "<name>: Not set up" (ModelSwitcher chipState).
const NOT_READY = (cli) => MODEL_SWITCHER.copy.chipTip(CLI_MARK.names[cli], MODEL_SWITCHER.copy.notReady);

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-cursor-scratch-')));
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
install('cursor-agent', 'fake-cursor-acp.mjs');
install('claude', 'fake-claude-sdk.mjs'); // the real host wants a claude to exist; no Claude chat is made here
const LOG = join(DIR, 'fake-cursor.jsonl');
writeFileSync(LOG, '');
const events = () => readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const CTRL = join(DIR, 'cursor-control.json');
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_CURSOR_PATH: join(BIN, 'cursor-agent'),
  FAKE_CURSOR_LOG: LOG, FAKE_CURSOR_HOME: join(DIR, 'cursor-home'),
};

let run;
let host;
const rpc = async (dir) => {
  const h = await hostRpc(dir);
  return { close: h.close, call: (m, p, ms = 30_000) => Promise.race([h.call(m, p), new Promise((_, j) => setTimeout(() => j(new Error(`${m}: no answer in ${ms} ms`)), ms))]) };
};
const textOf = async (id) => (await host.call('session.messages', { id })).messages.filter((m) => m.role === 'assistant').flatMap((m) => m.parts).filter((p) => p.type === 'text').map((p) => p.text).join('');
const getSession = async (id) => (await host.call('session.list', {})).find((x) => x.id === id);
const status = async (id) => (await getSession(id))?.status;
const statusIs = (id, s) => until(`${id} ${s}`, async () => (await status(id)) === s, 20_000);
let runFailed = false;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await rpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20_000);
  const proj = join(DIR, 'projects', 'alpha');
  mkdirSync(proj, { recursive: true });
  const project = await host.call('project.create', { path: proj });

  // ---- the account and the pre-flight
  const profiles = await host.call('profile.list', {});
  const acct = profiles.find((p) => p.id === 'cursor');
  check('the built-in Cursor account exists, is not billed per token, and has no folder', acct?.provider === 'cursor' && acct.kind === 'cursor-default' && acct.metered === false, acct);
  const pre = await host.call('cursor.check', {});
  check('cursor.check finds cursor-agent via IDX_CURSOR_PATH, reads the version, and says signed in', pre.found === true && pre.version === '2026.01.23-916f423' && pre.signedIn === true && pre.binary === 'cursor-agent', pre);

  // ---- IDX-532: the list before any chat (the host probes at start; the call below shares or repeats that probe)
  const listed = await host.call('account.models', { id: 'cursor', refresh: true }, 20_000); // IDX-1389 (2d734fd1e2): a bare call is cache-only
  check('IDX-532: account.models answers the CLI\'s real list with no chat ever started', listed.source === 'acp' && listed.models.length > 5 && listed.models.some((m) => m.value === 'composer-2.5') && !listed.stale && !listed.refreshing, listed.models.length);
  check('IDX-532: the probe sent no prompt, no model or mode switch, and created no chat', events().length > 0 && events().every((e) => e.event === 'start') && (await host.call('session.list', {})).length === 0, events().map((e) => e.event));
  const probePid = events().find((e) => e.event === 'start')?.pid;
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  await until('probe gone', () => (probePid && !alive(probePid) ? true : null), 4000).catch(() => {});
  check('IDX-532: the probe process is gone (killed by its own handle)', probePid !== undefined && !alive(probePid), probePid);

  // ---- a chat
  const s = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'cursor', permissionMode: 'ask' });
  check('a Cursor account starts a Cursor chat, never a Claude one', s.kind === 'cursor', { kind: s.kind });
  await statusIs(s.id, 'idle');
  const started = events().find((e) => e.event === 'start');
  check('started with `acp` only (Ask: no --mode, no --force, no --resume)', started && started.mode === 'agent' && started.force === false && started.resumeId === null && started.argv.at(-1) === 'acp', started);
  check('the billed default model was replaced by an included one before any prompt', events().some((e) => e.event === 'set_mode' && e.modeId === 'composer-2.5') && !events().some((e) => e.event === 'prompt'), events());
  const models = await host.call('session.models', { sessionId: s.id });
  check('the model list marks included and billed models', models.some((m) => m.value === 'composer-2.5' && /Included/.test(m.description)) && models.some((m) => m.value === 'gpt-5.2' && /Billed/.test(m.description)), models);

  await host.call('session.send', { id: s.id, input: { text: 'first question' } });
  await statusIs(s.id, 'done');
  check('a reply streams in and the chat ends Done', /Hello from fake Cursor \(composer-2.5/.test(await textOf(s.id)), await textOf(s.id));

  // ---- Ask: approval card
  await host.call('session.send', { id: s.id, input: { text: '!permission rm -rf build-output' } });
  await statusIs(s.id, 'needs_you');
  const pend = (await host.call('session.messages', { id: s.id })).pendingPermissions;
  check('Ask: one approval card for the shell command', pend.length === 1 && pend[0].tool === 'Bash', pend);
  await host.call('session.answerPermission', { id: s.id, permissionId: pend[0].id, decision: 'always' });
  await statusIs(s.id, 'done');
  await host.call('session.send', { id: s.id, input: { text: '!permission rm -rf build-output' } });
  await statusIs(s.id, 'done');
  const answers = events().filter((e) => e.event === 'permission_answer');
  check('"Always" is kept by IDX (no second card) and Cursor is answered allow-once both times', answers.length === 2 && answers.every((a) => a.outcome?.optionId === 'allow-once'), answers);

  // ---- Stop
  await host.call('session.send', { id: s.id, input: { text: '!hold' } });
  await statusIs(s.id, 'working');
  await host.call('session.interrupt', { id: s.id });
  await statusIs(s.id, 'idle');
  await host.call('session.send', { id: s.id, input: { text: 'after stop' } });
  await statusIs(s.id, 'done');
  check('Stop cancels the running turn and the chat answers again', /after stop/.test(JSON.stringify((await host.call('session.messages', { id: s.id })).messages)), {});

  // ---- resume
  const chatId = (await getSession(s.id)).providerSessionId;
  await host.call('processes.stop', { sessionId: s.id });
  await until('cursor-agent stopped', async () => (await host.call('processes.list', {})).processes.every((p) => p.sessionId !== s.id), 15_000);
  await host.call('session.send', { id: s.id, input: { text: 'remember me?' } });
  await statusIs(s.id, 'done');
  const restarted = events().filter((e) => e.event === 'start').at(-1);
  check('resume: the CLI restarts with --resume <the same chat id> and has the earlier turns', restarted.resumeId === chatId && restarted.earlierTurns >= 4 && /resumed after/.test(await textOf(s.id)), restarted);

  // ---- Bypass
  const b = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'cursor', permissionMode: 'bypass' });
  await statusIs(b.id, 'idle');
  const before = events().filter((e) => e.event === 'permission_answer').length;
  await host.call('session.send', { id: b.id, input: { text: '!permission rm -rf node_modules' } });
  await statusIs(b.id, 'done');
  check('Bypass: IDX answers by itself (no card) and --force is never passed', (await host.call('session.messages', { id: b.id })).pendingPermissions.length === 0 && events().filter((e) => e.event === 'permission_answer').length === before + 1 && events().filter((e) => e.event === 'start').every((e) => e.force === false), {});
  // IDX-739: the Bypass held list: a deploy waits on a card that says why; nothing is answered until the person does.
  // IDX-955: IDX-916 made Bypass run deploys by default; the held card needs the Publish kind set to "Hold and ask".
  await host.call('settings.set', { approvalBypassHeld: ['publish'] });
  await host.call('session.send', { id: b.id, input: { text: '!permission vercel deploy --prod' } });
  await until('Cursor deploy held on a card', async () => (await host.call('session.messages', { id: b.id })).pendingPermissions.length === 1, 15000);
  const heldCard = (await host.call('session.messages', { id: b.id })).pendingPermissions[0];
  check('IDX-739 Bypass: vercel deploy in a Cursor chat is held with its reason, not answered by IDX', heldCard?.held?.key === 'publish:vercel deploy' && events().filter((e) => e.event === 'permission_answer').length === before + 1, heldCard?.held);
  await host.call('session.answerPermission', { id: b.id, permissionId: heldCard.id, decision: 'deny' });
  await statusIs(b.id, 'done');

  // ---- the real window: the account list and a Cursor chat's account button
  const winId = (await host.call('window.list', {}))[0]?.id;
  const M = await rendererFor(PORTS, winId, 20_000);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`), 20_000);
  await openProject(M, project.id);
  const inStore = await until('window knows the Cursor account', () => M.eval(`(() => { const p = window.__idxTest.getState().profiles.find((x) => x.id === 'cursor'); return p ? { provider: p.provider, kind: p.kind } : null; })()`), 15_000).catch(() => null);
  check('the window lists the Cursor account (provider cursor) beside Claude and Gemini', inStore?.provider === 'cursor' && inStore.kind === 'cursor-default', inStore);
  if (!(await M.eval(`!!document.querySelector('[data-chat-row="${s.id}"] button')`))) { await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`); await sleep(500); }
  await until('chat row', () => M.eval(`!!document.querySelector('[data-chat-row="${s.id}"] button')`), 10_000);
  await M.eval(`document.querySelector('[data-chat-row="${s.id}"] button').click()`);
  const named = await until('header names Cursor', () => M.eval(`(() => { const m = document.querySelector('[data-cli-mark="cursor"]'); const t = m ? (m.getAttribute('aria-label') || '') + ' ' + (m.textContent || '') : ''; return /Cursor/.test(t) ? t : null; })()`), 10_000).catch(() => null);
  check('the open Cursor chat names Cursor in the header', !!named && /Cursor/.test(named), named);

  // ---- Chat | Terminal (IDX-468): the same chat in `cursor-agent --resume <chat id>`, one writer at a time
  const curProcs = () => execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n').filter((l) => l.includes(`${BIN}/cursor-agent`) && !l.includes('--version') && !l.includes(' ps '));
  const acpProcs = () => curProcs().filter((l) => l.includes(`--resume ${chatId} acp`)); // this chat's own Cursor process (the Bypass chat has another)
  const tuiProcs = () => curProcs().filter((l) => /--resume/.test(l) && !/ acp/.test(l));
  const sha = (x) => createHash('sha1').update(String(x)).digest('hex').slice(0, 10);
  const surface = (name) => M.eval(`(() => { const want = ${JSON.stringify(name)}; const r = [...document.querySelectorAll('[role=radio]')].find((e) => e.innerText.trim() === want); if (r) return { kind: 'radio', checked: r.getAttribute('aria-checked'), disabled: r.getAttribute('aria-disabled'), title: r.getAttribute('aria-description') || r.getAttribute('title') }; const b = [...document.querySelectorAll('button')].find((e) => (e.getAttribute('aria-label') || '').trim() === want); return b ? { kind: 'button', checked: b.getAttribute('aria-pressed'), disabled: b.getAttribute('aria-disabled') || (b.disabled ? 'true' : null), title: b.getAttribute('aria-description') || b.getAttribute('title') } : null; })()`);
  const clickSurface = (name) => M.eval(`(() => { const want = ${JSON.stringify(name)}; const r = [...document.querySelectorAll('[role=radio], button')].find((e) => (e.innerText || '').trim() === want || (e.getAttribute('aria-label') || '').trim() === want); if (r) r.click(); return !!r; })()`);
  // IDX-1259 (#1152): the header's terminal switch shows ONLY while the chat is shown as its terminal. From the chat the way in is
  // ⋯ ▸ Show terminal (key ⌥⌘., chat.showTerminal); Back to chat is ⌘⇧. (chat.back).
  const showTerminalItem = async () => {
    await M.eval(`document.querySelector('button[aria-label="More chat actions"]')?.click()`); await sleep(300);
    // Show terminal is a top row of the chat menu now (the menu keeps its few verbs on top, the rest under More): look there first, then under More.
    const find = `(() => { const r = [...document.querySelectorAll('[role=menuitem]')].find((e) => e.innerText.trim().startsWith('Show terminal')); return r ? { text: r.innerText.replace(/\\s+/g, ' ').trim(), disabled: r.getAttribute('aria-disabled') === 'true' || r.disabled === true } : null; })()`;
    let item = await M.eval(find);
    if (!item) { await M.eval(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find((e) => e.innerText.trim().startsWith('More'))?.click()`); await sleep(300); item = await M.eval(find); }
    await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await sleep(200);
    await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    return item;
  };
  await until('the Cursor chat is in front', () => M.eval(`!!document.querySelector('button[aria-label="More chat actions"]') && !!document.querySelector('[data-picker=model]')`), 15_000);
  const tg = await showTerminalItem();
  const headerSwitchOnChat = (await surface('Show as Cursor')) || (await surface('Cursor CLI')) || (await surface('Back to chat'));
  check('Terminal switch: from the chat, ⋯ ▸ Show terminal is offered (header switch only while shown as the terminal)', !!tg && !tg.disabled && !headerSwitchOnChat, { tg, headerSwitchOnChat });
  await host.call('session.send', { id: s.id, input: { text: 'one more before the terminal' } });
  await statusIs(s.id, 'done');
  check('Terminal switch: the chat\'s Cursor process is running before the switch', acpProcs().length === 1, acpProcs());
  await M.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '.', code: 'Period', metaKey: true, altKey: true, bubbles: true, cancelable: true })); true`);
  await until('one-writer heads-up', () => clickButton(M, '^Open in terminal$'), 8000);
  const te = await until('terminal started', () => events().filter((e) => e.event === 'terminal').at(-1), 20_000);
  check('Terminal switch: one writer: the chat\'s Cursor process was stopped BEFORE the terminal CLI started', acpProcs().length === 0, acpProcs());
  check('Terminal switch: ran `cursor-agent --resume <the chat id>` (id compared by hash; Ask mode: no --mode, never --force)', JSON.stringify(te.argv) === JSON.stringify(['--resume', '<id>']) && te.resumeIdSha === sha(chatId) && te.force === false && te.earlierTurns >= 6, te);
  const held = await getSession(s.id);
  const lockedMsg = await host.call('session.send', { id: s.id, input: { text: 'while in terminal' } }).then(() => null, (e) => e.message);
  check('Terminal switch: the chat is locked to the tab and refuses writes meanwhile', typeof held.handoff?.terminalId === 'string' && /continuing in the terminal/i.test(lockedMsg ?? ''), { handoff: held.handoff, lockedMsg });
  check('Terminal switch: the header offers Back to chat (now that it is shown as the terminal) and the real terminal fills the chat column', ((await surface('Back to chat')) !== null || (await surface('Cursor CLI'))?.checked === 'true') && await until('chat terminal', () => M.eval(`!!document.querySelector('[data-testid=chat-terminal]')`), 8000).then(() => true, () => false));
  await host.call('terminal.write', { terminalId: held.handoff.terminalId, data: 'typed in the terminal\r' });
  await statusIs(s.id, 'working');
  await statusIs(s.id, 'done');
  check('Terminal switch: working → done came from the terminal\'s output (no hooks)', (await getSession(s.id))?.status === 'done', (await getSession(s.id))?.status);
  await clickSurface('Back to chat');
  if ((await surface('Chat'))) await clickSurface('Chat');
  await until('terminal CLI closed', () => tuiProcs().length === 0, 15_000);
  check('Terminal switch: Chat closed the terminal CLI and the lock is gone', events().some((e) => e.event === 'terminal_exit') && (await getSession(s.id)).handoff === undefined, tuiProcs());
  const synced = (await host.call('session.messages', { id: s.id })).messages.flatMap((m) => m.parts).filter((p) => p.type === 'synced');
  check('Terminal switch: one honest marker says the terminal\'s turns are not shown here', synced.length === 1 && /Cursor keeps its history in its own store/.test(synced[0].note ?? ''), synced);
  await host.call('session.send', { id: s.id, input: { text: 'back in the chat' } });
  await statusIs(s.id, 'done');
  const after = events().filter((e) => e.event === 'start').at(-1);
  check('Terminal switch: the next message resumed the SAME chat (--resume the same id) and Cursor has the turn typed in the terminal', after.resumeId === chatId && after.earlierTurns > te.earlierTurns && acpProcs().length === 1, after);

  const cursorChip = await until('Cursor model chip names the included model', () => M.eval(`(() => { const l = document.querySelector('[data-picker=model]')?.getAttribute('aria-label') ?? null; return l === 'Model: composer-2.5' ? l : null; })()`), 10_000).catch(() => M.eval(`document.querySelector('[data-picker=model]')?.getAttribute('aria-label') ?? null`));
  check('IDX-470: the Cursor chat\'s model chip names the included model it resolves to ("Model: composer-2.5"), never "Model: Auto · included"', cursorChip === 'Model: composer-2.5', cursorChip);
  // Ticket 812: one searchable list. Newest first, then the rest in the same menu (Included, then Billed). No More models row.
  const cursorMenu = await M.eval(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const rows = () => [...document.querySelectorAll('[role=menu] [role^=menuitem], [data-model-tray] [role=option]')].map((e) => e.innerText.replace(/\\s+/g, ' ').trim());
    document.querySelector('[data-picker=model]').click(); await wait(400);
    // Ticket 1379 (#1335): the model picker is the data-model-tray element, not a role=menu.
    const menu = document.querySelector('[data-model-tray]') ?? document.querySelector('[role=menu]');
    const top = { text: menu?.textContent ?? '', rows: rows(), search: menu?.querySelector('[data-model-search]')?.placeholder ?? null };
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(200);
    return { top };
  })()`);
  const billedTop = cursorMenu.top.rows.filter((r) => /^(claude|gpt|gemini)-/.test(r));
  // Ticket 1379/1388 (#1335): the tray lists the newest models only (no Latest heading, no Default model row: the chip names the model the chat runs),
  // the rest sit behind "All <agent> models" and search. Included models come first, billed rows keep the Billed tag.
  const firstBilled = cursorMenu.top.rows.findIndex((r) => /Billed/.test(r));
  check('model menu: search box, no Auto row, no More models row, billed rows keep the Billed tag, the rest of the list sits behind "All Cursor models"', /^Search models/.test(cursorMenu.top.search ?? '') && !cursorMenu.top.rows.some((r) => /^Auto\b/.test(r)) && !cursorMenu.top.rows.some((r) => /^More models/.test(r)) && billedTop.length > 0 && billedTop.every((r) => /Billed/.test(r)) && cursorMenu.top.rows.some((r) => /^composer-2\.5/.test(r) && !/Billed/.test(r)) && /All Cursor models/.test(cursorMenu.top.text), cursorMenu.top.rows);
  check('Included models come before Billed ones in the same list', firstBilled > 0 && cursorMenu.top.rows.slice(0, firstBilled).every((r) => !/Billed/.test(r)) && cursorMenu.top.rows.slice(firstBilled).every((r) => /Billed/.test(r)), cursorMenu.top.rows);
  // ticket 472: a billed model asks once per project; Cancel changes nothing. A newest row, and one found by search.
  const billedAsk = (rowRe, viaSearch) => M.eval(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const find = (re) => [...document.querySelectorAll('[role=menu] [role^=menuitem], [data-model-tray] [role=option]')].find((e) => re.test(e.innerText));
    // Ticket 1388: Cancel returns to the open tray (it is itself a dialog), so only open it when it is closed, and look for the confirm by its words.
    if (!document.querySelector('[data-model-tray]')) { document.querySelector('[data-picker=model]').click(); await wait(400); }
    if (${viaSearch}) {
      const s = document.querySelector('input[data-model-search]') ?? document.querySelector('[data-model-search] input') ?? document.querySelector('[data-model-search]');
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      set.call(s, ${JSON.stringify(rowRe)}.replace('^', '').replace('\\\\.', '.'));
      s.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(200);
    }
    const row = find(new RegExp(${JSON.stringify(rowRe)}));
    if (!row) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return { error: 'no billed row' }; }
    row.click(); await wait(500);
    const confirmOf = () => [...document.querySelectorAll('[role=dialog], [role=alertdialog]')].find((e) => /bills per token/.test(e.innerText));
    const d = confirmOf();
    const out = { dialog: d ? d.innerText : null, chip: document.querySelector('[data-picker=model]')?.getAttribute('aria-label') };
    [...(d?.querySelectorAll('button') ?? [])].find((b) => b.innerText === 'Cancel')?.click(); await wait(300);
    out.closed = !confirmOf(); out.chipAfter = document.querySelector('[data-picker=model]')?.getAttribute('aria-label');
    return out;
  })()`);
  const asked = (a) => /bills per token/.test(a.dialog ?? '') && /Included in your plan/.test(a.dialog ?? '') && a.closed === true && a.chipAfter === a.chip && a.chip === 'Model: composer-2.5';
  const closeTrayAfter = () => M.eval(`document.querySelector('[data-model-search]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
  const askLatest = await billedAsk('^claude-opus-5-thinking-high', false);
  check('ticket 472: picking a billed model in Latest asks first (per-token cost, included stays free); Cancel keeps the model', asked(askLatest), askLatest);
  const askMore = await billedAsk('^gpt-5\\.3-codex', true);
  check('ticket 472: picking a billed model found by search asks first too; Cancel keeps the model', asked(askMore), askMore);
  await closeTrayAfter();
  M.close();

  // ---- signed out
  writeFileSync(CTRL, '{}');
  await host.call('settings.set', { cursorPath: join(BIN, 'cursor-agent') });
  // The host reads FAKE_CURSOR_STATE from its own env; a second copy of the fake that starts signed out stands in for a signed-out machine.
  const out = join(BIN, 'signed-out');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'cursor-agent'), `#!/bin/sh\nFAKE_CURSOR_STATE=signed_out exec ${join(BIN, 'cursor-agent')} "$@"\n`);
  chmodSync(join(out, 'cursor-agent'), 0o755);
  await host.call('settings.set', { cursorPath: join(out, 'cursor-agent') });
  const pre2 = await host.call('cursor.check', {});
  check('signed out: cursor.check says so and names the command to run, no login ran', pre2.signedIn === false && /cursor-agent login/.test(pre2.signInHint ?? ''), pre2);
  const so = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'cursor', permissionMode: 'ask' }).catch((e) => ({ error: String(e.message) }));
  const soId = so.id;
  if (soId) {
    await host.call('session.send', { id: soId, input: { text: 'hi' } }).catch(() => null);
    await until('signed-out chat shows its error', async () => (await getSession(soId)).status === 'error', 20_000).catch(() => null);
    const g = await getSession(soId);
    check('signed out: the chat says to run `cursor-agent login` in a terminal', /cursor-agent login/.test(`${g.lastError ?? ''}`), g.lastError);
  } else check('signed out: the chat says to run `cursor-agent login` in a terminal', /cursor-agent login/.test(so.error ?? ''), so);
  check('no login or authenticate was ever attempted', !events().some((e) => /auth|login/i.test(String(e.event))), {});

  // ---- IDX-475: the New chat page and Settings > Accounts say the same thing: signed out, old build, missing
  const M2 = await rendererFor(PORTS, winId, 20_000);
  const homeNotice = async (kind) => {
    // IDX-638: the full card shows for the CLI the composer is on; the others fold into one "Not set up" line.
    await M2.eval(`window.__idxTest.setState((s) => ({ activeProjectId: null, draft: { ...s.draft, profileId: 'cursor' }, claudeCheckNonce: s.claudeCheckNonce + 1 }))`);
    return until(`Home cursor notice ${kind}`, () => M2.eval(`document.querySelector('[data-testid=cursor-setup-notice]')?.getAttribute('data-kind') === ${JSON.stringify(kind)}`), 15_000).then(() => true, () => false);
  };
  await M2.eval(`window.__idxTest.setState((s) => ({ activeProjectId: null, draft: { ...s.draft, profileId: null }, claudeCheckNonce: s.claudeCheckNonce + 1 }))`);
  const folded = await until('cli menu folds Cursor under Not set up', async () => {
    await M2.eval(`void (document.querySelector('[data-model-tray]') || document.querySelector('[data-picker=model]')?.click())`); // ticket 1266: the agents and their "Not set up" state are the model tray's rail
    // IDX-1433 (review): the mark's place in the rail proved nothing (AGENT_ORDER already puts it after Claude). Hover the mark and read its
    // tooltip, where ticket 1379 put the state: "<name>: Not set up".
    return M2.eval(`(() => { const m = document.querySelector('[data-model-tray] [data-switch-agent=cursor]'); if (!m) return null; if (window.__idxHoverMark !== m) { window.__idxHoverMark = m; m.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })); } const tip = [...document.querySelectorAll('[role=tooltip]')].map((e) => e.innerText.trim()).find((x) => x.includes(${JSON.stringify(NOT_READY('cursor'))})); return tip ? 'cursor: ' + tip : null; })()`);
  }, 15000).catch((e) => { log('tray wait', String(e?.message).slice(0, 400)); return ''; });
  const trayText = await M2.eval(`({ text: (document.querySelector('[data-model-tray]')?.innerText || '').replace(/\\s+/g, ' ').slice(0, 200), marks: [...document.querySelectorAll('[data-switch-agent]')].map((m) => m.getAttribute('data-switch-agent')), tips: [...document.querySelectorAll('[role=tooltip]')].map((e) => e.innerText.trim()) })`).catch(() => null);
  await M2.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  check('New chat page, signed out, composer on Claude: the tray says Cursor is not set up on this Mac, no Cursor card', /cursor/.test(folded) && await M2.eval(`!document.querySelector('[data-testid=cursor-setup-notice]')`), { folded, tray: trayText });
  check('New chat page, signed out: one inline notice (run `cursor-agent login`)', await homeNotice('signed-out'));
  check('Settings account row, signed out: not-signed-in', (await host.call('account.status', { id: 'cursor' })).state === 'not-signed-in');
  const oldDir = join(BIN, 'old-build');
  mkdirSync(oldDir, { recursive: true });
  writeFileSync(join(oldDir, 'cursor-agent'), `#!/bin/sh\nFAKE_CURSOR_VERSION=2025.11.02-abcdef0 exec ${join(BIN, 'cursor-agent')} "$@"\n`);
  chmodSync(join(oldDir, 'cursor-agent'), 0o755);
  await host.call('settings.set', { cursorPath: join(oldDir, 'cursor-agent') });
  check('New chat page, old build: shows the build and the update command as text, never runs it', await homeNotice('old-build') && await M2.eval(`document.querySelector('[data-testid=cursor-command]')?.textContent === 'cursor-agent update'`));
  const oldSt = await host.call('account.status', { id: 'cursor' });
  check('Settings account row, old build: names the build and the update command', /2025\.11\.02-abcdef0/.test(oldSt.detail ?? '') && /cursor-agent update/.test(oldSt.detail ?? ''), oldSt);
  check('old build: no update was run (no event but --version/status)', !events().some((e) => /update/i.test(String(e.event))), {});
  // Missing: the binary is gone from the env path and the setting is cleared (renamed back below for the next section).
  await host.call('settings.set', { cursorPath: '' });
  renameSync(join(BIN, 'cursor-agent'), join(BIN, 'cursor-agent.off'));
  const gone = await host.call('cursor.check', {});
  check('missing: cursor.check says not found', gone.found === false, gone);
  check('New chat page, missing: inline notice with the install command as text', await homeNotice('missing') && await M2.eval(`document.querySelector('[data-testid=cursor-command]')?.textContent === ${JSON.stringify('curl https://cursor.com/install -fsS | bash')}`));
  check('Settings account row, missing: cli-missing', (await host.call('account.status', { id: 'cursor' })).problem === 'cli-missing');
  if (process.argv[2]) { mkdirSync(process.argv[2], { recursive: true }); await M2.shot(join(process.argv[2], 'cursor-home-missing.png')).catch(() => undefined); }
  await M2.eval(`window.__idxTest.setState((s) => ({ draft: { ...s.draft, profileId: null } }))`);
  M2.close();
  renameSync(join(BIN, 'cursor-agent.off'), join(BIN, 'cursor-agent'));

  // ---- IDX-515: cursor-agent 2026.10.22 (the captured session/new: modes agent/plan/ask + models with option suffixes)
  const newDir = join(BIN, 'new-shape');
  mkdirSync(newDir, { recursive: true });
  writeFileSync(join(newDir, 'cursor-agent'), `#!/bin/sh\nFAKE_CURSOR_SHAPE=new FAKE_CURSOR_VERSION=2026.10.22-27dcf5f exec ${join(BIN, 'cursor-agent')} "$@"\n`);
  chmodSync(join(newDir, 'cursor-agent'), 0o755);
  await host.call('settings.set', { cursorPath: join(newDir, 'cursor-agent') });
  const mark = events().length;
  const ns = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'cursor', permissionMode: 'ask' });
  await statusIs(ns.id, 'idle');
  const nev = () => events().slice(mark);
  check('2026.10.22: the chat starts on the included model Cursor already runs (full id, option suffix kept) with NO switch call', (await getSession(ns.id)).model === 'composer-2.5[fast=true]' && !nev().some((e) => /^set_/.test(String(e.event))), nev());
  const nmodels = await host.call('session.models', { sessionId: ns.id });
  check('2026.10.22: the model list is read from models.availableModels (45 rows, no router row), plan / billed marked by NAME', nmodels.length === 45 && !nmodels.some((m) => m.value === 'default[]') && /Included/.test(nmodels.find((m) => m.value === 'composer-2.5[fast=true]')?.description ?? '') && /Billed/.test(nmodels.find((m) => m.value.startsWith('gpt-5.5['))?.description ?? ''), nmodels.length);
  await host.call('session.send', { id: ns.id, input: { text: 'hello new shape' } });
  await statusIs(ns.id, 'done');
  check('2026.10.22: a reply streams in', /Hello from fake Cursor \(composer-2\.5\[fast=true\]/.test(await textOf(ns.id)), await textOf(ns.id));
  await host.call('session.setMode', { id: ns.id, mode: 'plan' });
  await host.call('session.setMode', { id: ns.id, mode: 'ask' });
  await until('Plan then back switched live', async () => nev().filter((e) => e.event === 'set_mode').length === 2, 8000).catch(() => null);
  check('2026.10.22: Plan switches live with session/set_mode plan, then agent; a model id is never sent as a mode', JSON.stringify(nev().filter((e) => e.event === 'set_mode').map((e) => e.modeId)) === '["plan","agent"]' && !nev().some((e) => e.event === 'set_mode_rejected'), nev());
  await host.call('session.setModel', { id: ns.id, model: 'composer-2.5[fast=true]' });
  const pick = nmodels.find((m) => m.value.startsWith('grok-4.7['))?.value;
  await host.call('session.setModel', { id: ns.id, model: pick });
  check('2026.10.22: picking another model sends the FULL id with session/set_config_option', nev().some((e) => e.event === 'set_config_option' && e.value === pick), nev().slice(-3));
  // ---- only billed models
  const billed = join(BIN, 'billed-only');
  mkdirSync(billed, { recursive: true });
  writeFileSync(join(billed, 'cursor-agent'), `#!/bin/sh\nFAKE_CURSOR_NO_INCLUDED=1 exec ${join(BIN, 'cursor-agent')} "$@"\n`);
  chmodSync(join(billed, 'cursor-agent'), 0o755);
  await host.call('settings.set', { cursorPath: join(billed, 'cursor-agent') });
  const bs = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'cursor', permissionMode: 'ask' });
  await statusIs(bs.id, 'idle');
  const refused = await host.call('session.send', { id: bs.id, input: { text: 'hi' } }).then(() => false, () => true);
  check('billed models only: the chat starts but refuses to send, and nothing was prompted', await hold('no billed prompt', () => refused && !events().some((e) => e.event === 'prompt' && e.text === 'hi' && e.model === 'gpt-5.2'), 500), events().slice(-3));
} catch (err) {
  runFailed = true; // IDX-1433: 'run completed' and 'teardown' always run (pass or fail), so the coverage line has no never-ran
  check('run completed', false, String(err?.stack ?? err));
} finally {
  try { host?.close(); } catch { /* gone */ }
  try { await run?.close(); } catch { /* gone */ }
  for (let i = 0; i < 20 && killLeftovers.length === 0; i++) await sleep(50);
  const left = killLeftovers(DIR);
  if (!runFailed) check('run completed', !runFailed, {});
  check('teardown: nothing of this run outlives it', left.length === 0, left.map((r) => r.command.slice(0, 120)));
  rmSync(DIR, { recursive: true, force: true });
}
const failed = list.filter((c) => !c.ok);
log(`${list.length - failed.length}/${list.length} checks passed`);
process.exit(failed.length === 0 ? 0 : 1);
