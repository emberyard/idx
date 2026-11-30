#!/usr/bin/env node
// IDX-460 A3 Fork to another CLI, live check: run before a release that touches it, after `pnpm build`.
//
//   node scripts/live/fork-check.mjs [outDir]      (pnpm live:fork)
//
// Hidden scratch IDX Dev with the REAL host and drivers on the fake Claude (fake-claude-sdk.mjs) and fake Grok (fake-grok.mjs). No real CLI,
// sign-in, network or user data. Labs > Chat memory record On.
//   1. a Claude chat with two real turns has a memory record;
//   2. ⌘K "Fork to another CLI…" opens the dialog; Grok is picked; Open the new chat -> a New chat DRAFT on Grok with the hand-off pack
//      in the box (heading, record lines with sources, last turns verbatim, transcript line); no chat was created and nothing was sent;
//   3. Enter sends it: one new Grok chat, the fake Grok received the pack as its prompt, and parent <-> fork are linked both ways;
//   4. Details > What IDX knows of the fork shows "Forked from …"; clicking it opens the parent chat.
// Exit 0 only when every check passes.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHAT_ACTIONS, CHAT_FORK } from '../../packages/protocol/src/config.ts';
import * as liveNav from './nav.mjs';
import { ROOT, hostRpc, launch, livePorts, log, openProject, rendererFor, results, skipIntro, sleep, until } from './lib.mjs';

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-fork-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-fork-scratch-')));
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
install('grok', 'fake-grok.mjs');
const GROK_HOME = join(DIR, 'grok-home');
mkdirSync(GROK_HOME, { recursive: true });
writeFileSync(join(GROK_HOME, 'auth.json'), '{}');
const LOG = join(DIR, 'fake.jsonl');
const AUTH = join(DIR, 'auth-state');
writeFileSync(LOG, '');
writeFileSync(AUTH, 'ok');
const events = () => readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_GROK_PATH: join(BIN, 'grok'), GROK_HOME,
  FAKE_CLAUDE_LOG: LOG, FAKE_GROK_LOG: LOG, FAKE_GROK_AUTH_FILE: AUTH, IDX_EMPTY_CHAT_IDLE_MS: '60000',
};
// IDX-1433 (IDX-1266): the pack opens with the wording in CHAT_FORK.copy.pack.heading (context, not a task); read it from config, never spell it here.
const PACK_LEAD = CHAT_FORK.copy.pack.heading('Claude', '', '').split('\u201C')[0];
const LAB = 'chats.memory-record';
const T = (C, expr) => C.eval(`(() => { const s = window.__idxTest; ${expr} })()`);
let run;
try {
  run = await launch(DIR, PORTS, ENV);
  const host = await hostRpc(DIR);
  const path = join(DIR, 'projects', 'fork-work');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path, name: 'fork-work' });
  await host.call('labs.set', { id: LAB, state: 'on' });
  const profiles = await host.call('profile.list', {});
  const claude = profiles.find((p) => p.provider === 'claude');
  const grok = profiles.find((p) => p.provider === 'grok');
  check('0 a Claude and a Grok account exist (fakes)', !!claude && !!grok, profiles.map((p) => [p.id, p.provider]));

  // ---------- 1. parent chat ----------
  const parent = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: claude.id });
  await host.call('session.send', { id: parent.id, input: { text: 'Build the IDX-460 hand-off for Grok' } });
  await until('first reply', async () => (await host.call('session.list', {})).find((s) => s.id === parent.id)?.status !== 'working' && (await host.call('session.messages', { id: parent.id, limit: 50 })).messages.some((m) => m.role === 'assistant'), 30000);
  await host.call('session.send', { id: parent.id, input: { text: 'then list what is left' } });
  const rec = await until('record', async () => { const r = await host.call('context.read', { chatId: parent.id }); return r.entries.filter((e) => e.kind === 'goal').length >= 2 ? r : null; }, 30000).catch(() => null);
  // IDX-1530: a chat's ticket is its stored label, never a key in message text; this chat has no label, so the ask's key makes no link line.
  check('1 the Claude chat has a memory record (goals, and no ticket line from the ask text)', !!rec && !rec.entries.some((e) => e.kind === 'link' && /IDX-460/.test(e.text)), rec?.entries.map((e) => [e.kind, e.text.slice(0, 40)]));

  // ---------- 2. fork dialog -> draft ----------
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1600,height:1000})`);
  const C = await rendererFor(PORTS, first.id);
  await until('app', () => C.eval(`!!window.__idxTest`), 30000);
  await skipIntro(C);
  await openProject(C, project.id);
  await T(C, `return s.actions.openChat(${JSON.stringify(project.id)}, ${JSON.stringify(parent.id)})`);
  await until('labs ready in window', () => C.eval(`!!document.querySelector('textarea[aria-label=Message]')`), 15000);
  await sleep(800);
  const before = (await host.call('session.list', {})).length;
  await T(C, `s.setState({ paletteOpen: true }); return 1`);
  await until('palette', () => C.eval(`!!document.querySelector('input[aria-label="Search projects, chats and commands"]')`), 8000);
  await C.eval(`(() => { const i = document.querySelector('input[aria-label="Search projects, chats and commands"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(CHAT_ACTIONS.forkTo.label.replace(/\u2026$/, ''))}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const opt = await until('palette row', () => C.eval(`(() => { const o = [...document.querySelectorAll('[role=option]')].find((x) => x.innerText.startsWith(${JSON.stringify(CHAT_ACTIONS.forkTo.label.replace(/\u2026$/, ''))})); if (o) { o.click(); return true; } return null; })()`), 8000).catch(() => null);
  check(`2 ⌘K offers "${CHAT_ACTIONS.forkTo.label}"`, opt === true);
  await until('dialog', () => C.eval(`!!document.querySelector('[data-fork-to]')`), 8000);
  const accounts = await C.eval(`[...document.querySelectorAll('[data-fork-account]')].map((e) => [e.dataset.forkCli, e.querySelector('input').checked])`);
  check('2 the dialog lists the accounts and picks one of another CLI by default (never Claude for a Claude chat)', accounts.length >= 2 && accounts.filter(([, on]) => on).length === 1 && accounts.find(([, on]) => on)[0] !== 'claude', accounts);
  await C.eval(`document.querySelector('[data-fork-account="${grok.id}"] input').click()`);
  await until('confirm enabled', () => C.eval(`!document.querySelector('[data-fork-confirm]').disabled`), 8000);
  await C.eval(`document.querySelector('[data-fork-confirm]').click()`);
  const box = await until('pack in the box', () => C.eval(`(() => { const t = document.querySelector('textarea[aria-label=Message]'); return t && t.value.startsWith(${JSON.stringify(PACK_LEAD)}) ? t.value : null; })()`), 15000).catch(() => null);
  check('2 a New chat draft opens with the hand-off pack in the box', !!box, box?.slice(0, 200));
  // IDX-1433 (IDX-1266): the hand-over carries the conversation, not the record lines (buildForkPack gets `entries: []`), so the "quotes the record with sources" and "Ticket IDX-460" checks are retired; the last turns, the no-transcript line and the chat id still apply.
  check('2 the pack quotes the last turns verbatim, says anything else is asked for, and names the chat', !!box && /Me: then list what is left/.test(box) && box.includes(CHAT_FORK.copy.pack.noTranscript) && box.includes(parent.id), box?.slice(0, 1500));
  const chipNow = await C.eval(`(() => { const c = document.querySelector('[data-picker=model]')?.getAttribute('data-cli'); return c ? ({ claude: 'Claude', gemini: 'Gemini', agy: 'Antigravity', grok: 'Grok', cursor: 'Cursor' })[c] ?? c : null; })()`); // ticket 1266: the model chip carries the agent in data-cli
  check('2 the draft is on Grok', /Grok/.test(chipNow ?? ''), chipNow);
  const mid = (await host.call('session.list', {})).length;
  check('2 nothing was created or sent yet (draft rule)', mid === before && !events().some((e) => e.event === 'prompt' && e.pid !== undefined && JSON.stringify(e).includes('carried over from')), { before, mid });

  // ---------- 3. send -> linked fork ----------
  // Review compaction and hand-off ships On: a fork pack waits for Approve, and Approve does not send.
  await C.eval(`document.querySelector('[data-testid=context-review-approve]')?.click()`);
  await sleep(400);
  await C.eval(`document.querySelector('button[aria-label=Send]').click()`);
  const child = await until('fork chat', async () => (await host.call('session.list', {})).find((s) => s.kind === 'grok' && s.projectId === project.id) ?? null, 20000).catch(() => null);
  check('3 Enter creates one Grok chat in the same project', !!child && (await host.call('session.list', {})).length === before + 1, child && { id: child.id, kind: child.kind });
  const sent = child ? await until('fork first message', async () => (await host.call('session.messages', { id: child.id, limit: 20 })).messages.find((m) => m.role === 'user') ?? null, 20000).catch(() => null) : null;
  const sentText = sent?.parts?.map((x) => x.text ?? '').join('') ?? '';
  const prompted = await until('grok prompt', () => events().some((e) => e.event === 'prompt') || null, 20000).catch(() => null);
  check('3 the fork\'s first message is the pack as it was in the box, and the fake Grok got a prompt', sentText.startsWith(PACK_LEAD) && sentText === box && prompted === true, { len: sentText.length, boxLen: box?.length, events: events().map((e) => e.event).slice(-6) });
  const up = child ? await until('link', async () => { const f = await host.call('context.forks', { chatId: child.id }); return f.parent ? f : null; }, 10000).catch(() => null) : null;
  const down = await host.call('context.forks', { chatId: parent.id });
  check('3 parent and fork are linked both ways', up?.parent?.sessionId === parent.id && down.children.some((c) => c.sessionId === child?.id && c.kind === 'grok'), { up, down });

  // ---------- 4. link in What IDX knows ----------
  await liveNav.pane(C, 'info'); // IDX-1433: Details is the `info` pane toggle
  // IDX-1433 (IDX-1266, Details v5): the fork link is the earlier agent in Details > "Agents in this chat" (`[data-agent-leg=earlier]`) with an Open link;
  // "What IDX knows" (MemoryView's "Forked from" line) is no longer the surface for it. Same facts checked: the fork names its parent's agent, and Open goes to the parent chat.
  await until('agent legs', () => C.eval(`!!document.querySelector('[data-details-column] [data-agent-leg=earlier]')`), 15000);
  const link = await C.eval(`document.querySelector('[data-details-column] [data-agent-leg=earlier]')?.innerText ?? null`);
  check('4 Details of the fork lists the earlier agent (Claude) it was forked from, with an Open link', !!link && /Claude/.test(link) && /open/i.test(link), link);
  await C.eval(`[...document.querySelectorAll('[data-details-column] [data-agent-leg=earlier] button, [data-details-column] [data-agent-leg=earlier] a')].find((e) => /open/i.test(e.innerText))?.click()`);
  const front = await until('parent in front', () => T(C, `const st = s.getState(); return st.activeSessionByProject[${JSON.stringify(project.id)}] === ${JSON.stringify(parent.id)} ? true : null`), 10000).catch(() => null);
  check('4 clicking it opens the parent chat', front === true);
  host.close();
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
} finally {
  if (run) await run.close();
}
writeFileSync(join(OUT, 'fork-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);
