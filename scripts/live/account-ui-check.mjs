#!/usr/bin/env node
// Account switch menu, terminal --mcp-config and queue drag check (IDX-345): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/account-ui-check.mjs [outDir]      (pnpm live:acctui)
//
// Things the feature agents only unit-tested, driven in the real window with fake CLIs (scripts/live/fake-claude-sendnow.mjs), scratch
// data dir and HOME, CDP only, no sign-in, nothing on the real screen:
//   1. IDX-288: the account button of a STARTED chat opens "Switch this chat to" with the other Claude accounts (not the current one,
//      no Gemini); choosing one shows the warning first; Stay changes nothing; Continue moves the chat, by hand.
//   2. IDX-287: a Claude terminal launched for a Share-my-setup account runs `claude --mcp-config <account folder>/idx-mcp.json`.
//   3. IDX-340: queued messages reorder by the real drag (dragstart/dragover/drop on the handle and rows) and by Option+Arrow on the
//      handle; the list changes only when the host confirms, and the agent reads the new order.
// Exit 0 only when every check passes.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLI_CHIP } from '../../packages/protocol/src/config.ts';
import { pickInTray, showAgent } from './picker-dom.mjs';
import { ROOT, hold, hostRpc, killLeftovers, launch, log, openProject, rendererFor, results, skipIntro, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-acctui-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-acctui-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
const HOME = join(DIR, 'home');
mkdirSync(join(HOME, '.claude'), { recursive: true });
// A made-up setup of the user: one safe MCP server (the scratch HOME, never the real ~/.claude.json).
writeFileSync(join(HOME, '.claude.json'), JSON.stringify({ mcpServers: { fine: { command: 'node', args: ['s.js'] } } }));
const body = readFileSync(join(ROOT, 'scripts/live/fake-claude-sendnow.mjs'), 'utf8').replace(/^#!.*\n/, '');
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${body}`);
chmodSync(join(BIN, 'claude'), 0o755);
const CLAUDE_LOG = join(DIR, 'fake-claude.jsonl');
writeFileSync(CLAUDE_LOG, '');
const readLog = () => readFileSync(CLAUDE_LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: CLAUDE_LOG, FAKE_TOOL_MS: '20000', FAKE_STREAM_MS: '8000', FAKE_HOLD_MS: '25000', FAKE_CLI_MB: '20',
  PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`,
};

let run;
let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  await skipIntro(M);
  const path = join(DIR, 'projects', 'p');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(M, project.id);
  const accA = await host.call('account.create', { kind: 'claude-subscription', label: 'Switch A', config: {} });
  const accB = await host.call('account.create', { kind: 'claude-subscription', label: 'Switch B', config: {} });
  await host.call('account.create', { kind: 'gemini-api-key', label: 'Gem Key', config: { apiKey: 'AIza-NOT-REAL-FIXTURE' } });
  const sessions = async () => host.call('session.list', { includeArchived: true });
  const sessOf = async (id) => (await sessions()).find((x) => x.id === id);
  const text = (m) => m.parts.map((p) => p.text ?? '').join('');
  const openChat = async (id) => {
    if (!(await M.eval(`!!document.querySelector('[data-chat-row="${id}"] button')`))) { await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`); await sleep(500); }
    await until('chat row', () => M.eval(`!!document.querySelector('[data-chat-row="${id}"] button')`), 10000);
    await M.eval(`document.querySelector('[data-chat-row="${id}"] button').click()`);
    await sleep(900);
  };

  // ---------- 1. the account button of a started chat ----------
  const chat = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: accA.id, permissionMode: 'ask' });
  await host.call('session.send', { id: chat.id, input: { text: 'hello' } });
  await until('first reply', async () => ['idle', 'done'].includes((await sessOf(chat.id))?.status) && (await host.call('session.messages', { id: chat.id })).messages.some((m) => m.role === 'assistant'), 30000);
  // The window learns of accounts made behind its back at its next load (the wizard refreshes the list itself).
  await M.eval('location.reload()');
  await until('window ready again', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`), 20000);
  await openProject(M, project.id); // IDX-419: the reload drops the tab opened above
  await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
  await until('chat row after reload', () => M.eval(`!!document.querySelector('[data-chat-row="${chat.id}"] button')`), 8000);
  await openChat(chat.id);
  // ticket 1266: the account button is gone from the message box row; the model chip opens the tray (a started chat moves to another account of its agent through the same warning).
  // Ticket 1379 (#1335): no account rail. The Claude mark narrows the list; each Claude account is a heading over its models, and a row of B's picks B.
  const btn = `button[data-picker="model"]`;
  const showClaude = () => until('Claude accounts as headings', async () => (await M.eval(`(${showAgent})('claude')`)) && M.eval(`[...document.querySelectorAll('[data-model-tray] [role=listbox] [role=group]')].some((g) => (g.getAttribute('aria-label') ?? '').includes('Switch B'))`), 5000);
  await until('account button', () => M.eval(`!!document.querySelector('${btn}')`), 8000).catch(async (e) => { throw new Error(e.message + ' :: ' + JSON.stringify(await M.eval(`({ labels: [...document.querySelectorAll('button[aria-label]')].map((b) => b.getAttribute('aria-label')).filter((l) => /ccount|Claude/.test(l)), picker: [...document.querySelectorAll('[data-picker]')].map((b) => b.dataset.picker + ':' + b.getAttribute('aria-label')), hasComposer: !!document.querySelector('textarea[aria-label=Message]'), url: location.href })`))); });
  check('the account button of a started chat is a menu (not disabled)', (await M.eval(`document.querySelector('${btn}')?.disabled === false`)) === true);
  await M.eval(`document.querySelector('${btn}').click()`);
  await until('switch menu', () => M.eval(`!!document.querySelector('[data-model-tray]')`), 5000);
  await showClaude();
  const menu = await M.eval(`document.querySelector('[data-model-tray]')?.innerText.replace(/\\s+/g, ' ') ?? ''`);
  check('the model tray lists Switch B under Claude (the heading "Switch this chat to" is gone)', /Switch B/.test(menu), menu);
  check('Claude\'s accounts do not include a Gemini account', !menu.includes('Gem Key'), menu);
  const pickItem = () => until('a Switch B row', () => M.eval(`(${pickInTray})(null, ${JSON.stringify({ id: accB.id, agent: 'claude' })})`), 5000);
  await pickItem();
  const warn = await until('warning', () => M.eval(`document.querySelector('[data-testid=switch-warning]')?.innerText.replace(/\\s+/g, ' ') ?? null`), 5000).catch(() => null);
  check('a warning comes first, naming the move, and nothing moved yet', !!warn && (await sessOf(chat.id)).profileId === accA.id && /Continue this chat with Switch B instead of Switch A/.test(await M.eval(`document.querySelector('[role=dialog]')?.innerText ?? ''`)), warn);
  const dlgBtn = (re) => M.eval(`(() => { const b = [...document.querySelectorAll('[role=dialog] button')].find((b) => new RegExp(${JSON.stringify(re)}).test(b.innerText.trim())); if (b) b.click(); return !!b; })()`);
  await dlgBtn('^Stay$');
  check('Stay closes it and the chat is still on Switch A', await hold('dialog stays closed', async () => !(await M.eval(`!!document.querySelector('[role=dialog]')`)) && (await sessOf(chat.id)).profileId === accA.id, 500));
  await M.eval(`document.querySelector('${btn}').click()`);
  await until('switch menu again', () => M.eval(`!!document.querySelector('[data-model-tray]')`), 5000);
  await showClaude();
  await pickItem();
  await until('warning again', () => M.eval(`!!document.querySelector('[data-testid=switch-warning]')`), 5000);
  await dlgBtn('^Continue with it$');
  check('Continue moves the chat to Switch B (by hand)', await until('moved', async () => (await sessOf(chat.id)).profileId === accB.id, 15000).catch(() => false));
  check('and the button now names Switch B', await until('button renamed', () => M.eval(`new RegExp('^' + ${JSON.stringify(CLI_CHIP.ariaPrefix)} + ': Claude · Switch B').test(document.querySelector('button[data-picker=profile]')?.getAttribute('aria-label') ?? '')`), 8000).catch(() => false));

  // ---------- 2. the terminal line carries --mcp-config for a Share-my-setup account ----------
  const termId = 'acctui-term-b';
  await host.call('terminal.open', { terminalId: termId, projectId: project.id, cwd: path, cols: 100, rows: 30, profileId: accB.id, launch: { type: 'claude' } });
  const started = await until('fake claude started by the terminal', () => readLog().find((e) => e.event === 'start' && (e.args ?? []).includes('--mcp-config') && !(e.args ?? []).includes('--output-format')), 20000).catch(() => null);
  const mcpPath = join(accB.folder, 'idx-mcp.json');
  const args = started?.args ?? [];
  check('terminal: `claude --mcp-config <the account\'s idx-mcp.json>` is on the launch line', !!started && args[args.indexOf('--mcp-config') + 1] === mcpPath && existsSync(mcpPath), JSON.stringify(args));
  check('terminal: the file holds only the safe server, no sign-in state', existsSync(mcpPath) && JSON.stringify(Object.keys(JSON.parse(readFileSync(mcpPath, 'utf8')).mcpServers)) === '["fine"]');

  // ---------- 3. queued messages: real drag and Option+Arrow ----------
  const q = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  await host.call('session.send', { id: q.id, input: { text: '!long step' } });
  const prov = await until('provider session id', async () => (await sessOf(q.id))?.providerSessionId, 15000);
  const qlog = () => readLog().filter((e) => e.sessionId === prov);
  await until('tool running', () => qlog().some((e) => e.event === 'turn'), 30000);
  for (const t of ['first A', 'then B', 'last C']) await host.call('session.send', { id: q.id, input: { text: t } });
  const queuedNow = async () => (await host.call('session.messages', { id: q.id })).messages.filter((m) => m.queued).map(text);
  check('three messages wait in the order sent', (await queuedNow()).join('|') === 'first A|then B|last C', await queuedNow());
  await openChat(q.id);
  await until('queue rows', () => M.eval(`document.querySelectorAll('[data-queued][data-queue-pos]').length === 3`), 10000);
  const uiOrder = () => M.eval(`[...document.querySelectorAll('[data-queued][data-queue-pos]')].sort((a, b) => a.dataset.queuePos - b.dataset.queuePos).map((e) => e.innerText.replace(/\\s+/g, ' '))`);
  const hasText = (arr, i, t) => (arr[i] ?? '').includes(t);
  // drag the handle of C onto the top half of A (the bottom half of a row is "after")
  const drag = (fromPos, toPos, frac) => M.eval(`(() => {
    const rows = [...document.querySelectorAll('[data-queued][data-queue-pos]')];
    const row = (p) => rows.find((r) => r.dataset.queuePos === String(p));
    const handle = row(${fromPos}).querySelector('[data-queue-handle]');
    const target = row(${toPos});
    const dt = new DataTransfer();
    const r = target.getBoundingClientRect();
    const y = r.top + r.height * ${frac};
    const ev = (type, el, extra = {}) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 10, clientY: y, ...extra }));
    ev('dragstart', handle); ev('dragenter', target); ev('dragover', target); ev('drop', target); ev('dragend', handle);
    return true;
  })()`);
  await drag(2, 0, 0.1);
  const afterDrag = await until('drag applied', async () => (await queuedNow()).join('|') === 'last C|first A|then B', 10000).catch(() => false);
  check('drag: C dropped on the top half of A is now first, confirmed by the host', afterDrag, await queuedNow());
  await sleep(600);
  const ui1 = await uiOrder();
  check('drag: the thread shows the same order ("last C" first in line)', hasText(ui1, 0, 'last C') && hasText(ui1, 1, 'first A') && hasText(ui1, 2, 'then B'), ui1);
  // Option+Down on the focused handle of the first message moves it one later
  await M.eval(`document.querySelector('[data-queued][data-queue-pos="0"] [data-queue-handle]').focus()`);
  await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, modifiers: 1 });
  await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, modifiers: 1 });
  const afterKey = await until('key applied', async () => (await queuedNow()).join('|') === 'first A|last C|then B', 10000).catch(() => false);
  check('Option+Down on a handle moves that message one later (host confirmed)', afterKey, await queuedNow());
  check('focus stays on the moved message\'s handle', await until('focus', () => M.eval(`document.activeElement?.matches?.('[data-queue-handle]') && document.activeElement.closest('[data-queued]')?.dataset.queuePos === '1'`), 5000).catch(() => false));
  // the agent reads them in the final order when the tool ends
  const ended = await until('turn end', () => qlog().filter((e) => e.event === 'end').length >= 1, 90000).catch(() => false);
  const folded = qlog().find((e) => e.event === 'end')?.folded ?? [];
  check('the agent read them in the dragged order', !!ended && folded.join('|') === 'first A|last C|then B', folded);
  host.close();
} catch (e) {
  check('script ran to the end', false, String(e.stack ?? e).slice(0, 800));
} finally {
  await run?.close().catch(() => undefined);
  const stray = killLeftovers(DIR);
  check('no process left behind', stray.length === 0, stray.map((r) => r.command.slice(0, 120)));
  const failed = list.filter((r) => !r.ok);
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(list, null, 1));
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
