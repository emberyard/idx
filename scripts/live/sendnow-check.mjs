#!/usr/bin/env node
// Send / Send now / Redirect check (ticket 199): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/sendnow-check.mjs [outDir]
//
// A hidden scratch IDX Dev (scratch data dir and HOME) with the REAL chat drivers on fake CLIs: scripts/live/fake-claude-sendnow.mjs
// (long turns; orders a mid-turn message by its priority exactly as the real CLI was measured to) and fake-gemini-acp.mjs (no
// mid-turn input: a second prompt aborts the running one). Never the user's data, CLIs, Keychain or screen; no sign-in; no model.
//   1. Send: a message sent during a long tool call is read in the SAME turn, at the tool boundary (priority next, one result).
//   2. Send now: while a reply is being written it cuts in at once; while a tool runs the tool moves to the background (IDX-689; nothing killed).
//   3. Redirect kills the running tool and sends. A queued message can be withdrawn; the queue can be reordered (ticket 340) and the agent reads it in the new order.
//   4. Blocked: with an approval waiting, a typed message waits queued and approves nothing; once answered the agent reads it;
//      Send now dismisses the card (never allows it) and sends. A stopped chat is resumed and then sent to.
//   5. Nothing is lost: the CLI killed with a message unread, and the whole app killed with one unread, both keep it in the chat, paused (section 5b: its Resume, Edit, Remove, Undo).
//   6. Gemini: the host holds the message (one prompt only reaches the CLI), refuses Send now with the reason, sends it when the turn ends.
//   7. The window: hint text, ⌃↵ sends now, Enter with an approval waiting asks first and sends nothing, a second Enter queues it.
//   0. IDX-1407 (owner, 25 Nov): a message queued behind a QUESTION card says so and offers, at once, Skip the card and send now (dismissed,
//      nothing approved, read once) and Use as the answer; in the box the second Enter skips the question and sends now. Pictures at
//      2576x1449 and 1440x900. `SENDNOW_ONLY=1407` runs this section alone.
//   9. IDX-739: a message read mid-run with no reply after it makes the Stop hook ask once (and not when the agent did reply); the wait guard holds an
//      endless sleep / uncapped loop / self-matching pgrep -f with a reason (also in Bypass); the Delivered chip, the Expected chip and the long-reply fold show.
//   8. IDX-689: a message waiting behind ONE long shell command (with a background sub-agent): IDX holds nothing, the line names the step and
//      its time, a status question gets IDX's own answer, Send now appears on the message after 30 s without moving anything, and moves the
//      step to the background (never killed) so the message is read at once; with only background work left a new message runs at once.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, hostTokenOf, killLeftovers, launch, log, rendererFor, results, settled, sleep, until, openProject, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-sendnow-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-sendnow-scratch-')));
// A fixed renderer port keeps the page origin (so localStorage, where a handed-back message is saved) across the relaunch in section 5.
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const TOOL_MS = 4000;
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
const install = (name, src) => {
  writeFileSync(join(BIN, name), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live', src), 'utf8').replace(/^#!.*\n/, '')}`);
  chmodSync(join(BIN, name), 0o755);
};
install('claude', 'fake-claude-sendnow.mjs');
install('gemini', 'fake-gemini-acp.mjs');
const CLAUDE_LOG = join(DIR, 'fake-claude.jsonl');
const GEMINI_LOG = join(DIR, 'fake-gemini.jsonl');
writeFileSync(CLAUDE_LOG, '');
writeFileSync(GEMINI_LOG, '');
const readLog = (f) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
// The fake CLIs log the provider's session id (`s.prov`, learned after the first send), not IDX's own chat id.
const cl = (s) => readLog(CLAUDE_LOG).filter((e) => s.prov !== undefined && e.sessionId === s.prov);
const gl = (s) => readLog(GEMINI_LOG).filter((e) => s.prov !== undefined && e.sessionId === s.prov.replace(/^gemini:/, ''));
/** Every `session.event` the host broadcasts, kept (a second socket beside the window's own). */
async function hostEvents(dir) {
  const lock = JSON.parse(readFileSync(join(dir, 'data', 'host.json'), 'utf8'));
  const ws = new WebSocket(`ws://127.0.0.1:${lock.port}/?token=${encodeURIComponent(await hostTokenOf(dir, lock))}`);
  await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  const seen = [];
  ws.addEventListener('message', (m) => { try { const d = JSON.parse(m.data); if (d.method === 'session.event') seen.push(d.params); } catch { /* not json */ } });
  return { seen, close: () => ws.close() };
}
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_GEMINI_PATH: join(BIN, 'gemini'), GEMINI_API_KEY: 'fake-key-never-sent',
  FAKE_CLAUDE_LOG: CLAUDE_LOG, FAKE_GEMINI_LOG: GEMINI_LOG, FAKE_TOOL_MS: String(TOOL_MS), FAKE_STREAM_MS: '8000', FAKE_HOLD_MS: '25000', FAKE_CLI_MB: '20',
  PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`,
};

let run;
let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const events = await hostEvents(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  let first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  let M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  const path = join(DIR, 'projects', 'p');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(M, project.id);
  const profiles = await host.call('profile.list', {});
  const geminiAcct = profiles.find((p) => p.provider === 'gemini' && !String(p.kind ?? '').startsWith('antigravity'));

  const chat = (kind = 'claude', mode = 'ask') => host.call('session.create', { projectId: project.id, kind, ...(kind === 'gemini' && geminiAcct ? { profileId: geminiAcct.id, meteredConsent: true } : { profileId: 'personal' }), permissionMode: mode });
  const send = async (s, text, delivery) => {
    const r = await host.call('session.send', { id: s.id, input: { text, ...(delivery ? { delivery } : {}) } });
    if (s.prov === undefined) s.prov = await until('provider session id', async () => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === s.id)?.providerSessionId, 15000);
    return r;
  };
  const messages = async (s) => host.call('session.messages', { id: s.id });
  const status = async (s) => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === s.id)?.status;
  const textOf = (m) => m.parts.map((p) => p.text ?? '').join('');
  const queued = async (s) => (await messages(s)).messages.filter((m) => m.queued && !m.paused);
  // ticket 1878: a message the agent never read stays in the chat, paused.
  const paused = async (s) => (await messages(s)).messages.filter((m) => m.paused);
  const turnEnded = (s, n = 1) => until(`${n} turn end(s)`, () => cl(s).filter((e) => e.event === 'end').length >= n, 30000);
  const userLog = (s, t) => cl(s).find((e) => e.event === 'user' && e.text.startsWith(t));
  const replayLog = (s, t) => cl(s).find((e) => e.event === 'replay' && e.text.startsWith(t));
  const calm = async (s) => until('chat calm', async () => ['idle', 'done'].includes(await status(s)), 30000);

  const openChat = async (id) => {
    // A waiting chat is only the Needs you row (data-needs-row), not a project chat row.
    const present = () => M.eval(`!!document.querySelector('[data-chat-row="${id}"] button, [data-needs-row="${id}"] button')`);
    if (!(await present())) {
      await M.eval(`[...document.querySelectorAll('[data-show-all-chats]')].forEach((b) => b.click())`);
      // After the relaunch in section 5 the project's fold can come back closed: open it (as bgjobs-check does).
      if (!(await present())) { await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`); await sleep(500); }
    }
    await until('chat row', present, 10000).catch(async (e) => {
      // Say what the sidebar held instead, so a missing row is diagnosable (IDX-1407).
      const seen = await M.eval(`JSON.stringify({ rows: [...document.querySelectorAll('[data-chat-row]')].map((r) => r.getAttribute('data-chat-row').slice(0, 8)), projects: [...document.querySelectorAll('[data-project-row]')].map((r) => r.textContent.slice(0, 40)), more: [...document.querySelectorAll('[data-show-all-chats]')].map((b) => b.textContent.slice(0, 40)), page: [...document.querySelectorAll('[data-home-page],[data-projects-page],[data-new-chat-page],[data-placement]')].map((x) => x.getAttributeNames().filter((n) => n.startsWith('data-')).join(' ')) })`).catch(() => 'n/a');
      log('openChat: row missing for', id.slice(0, 8), seen);
      await M.shot(join(OUT, `openchat-missing-${id.slice(0, 8)}.png`)).catch(() => null);
      throw e;
    });
    await M.eval(`document.querySelector('[data-chat-row="${id}"] button, [data-needs-row="${id}"] button').click()`);
    await sleep(900);
  };
  const press = async (key, modifiers = 0) => { await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key === 'Enter' ? 'Enter' : key, windowsVirtualKeyCode: key === 'Enter' ? 13 : 27, modifiers }); await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key === 'Enter' ? 'Enter' : key, windowsVirtualKeyCode: key === 'Enter' ? 13 : 27, modifiers }); };
  const typeInto = async (text) => { await M.eval(`document.querySelector('textarea[aria-label=Message]').focus()`); await M.send('Input.insertText', { text }); await sleep(150); };
  const CTRL = 2;
  const draftText = () => M.eval(`document.querySelector('textarea[aria-label=Message]')?.value ?? null`);

  // ---------- 5b. ticket 1878: paused rows ----------
  async function pausedSection() {
    const theme = (value) => M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
    const rows = () => M.eval(`[...document.querySelectorAll('[data-testid=paused-message]')].map((r) => r.textContent)`);
    const click = (testid, n = 0) => M.eval(`document.querySelectorAll('[data-testid=${testid}]')[${n}].click()`);
    const users = async (s, text) => (await messages(s)).messages.filter((m) => m.role === 'user' && textOf(m) === text);
    const p = await chat();
    await send(p, '!long step');
    await until('tool running', () => cl(p).some((x) => x.event === 'turn'));
    await send(p, 'first paused note');
    await send(p, 'second paused note');
    await send(p, 'third paused note');
    await openChat(p.id);
    await M.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await theme('dark');
    await host.call('session.interrupt', { id: p.id });
    await until('three paused', async () => (await paused(p)).length === 3, 15000);
    await until('three rows', async () => (await rows()).length === 3, 6000);
    await calm(p);
    await sleep(500);
    await M.shot(join(OUT, 'paused-rows-1440.png')).catch(() => null);
    const shown = await rows();
    check('paused rows: Stop keeps every unread message in the chat, in order, and the box stays empty', shown[0].includes('first paused note') && shown[1].includes('second paused note') && shown[2].includes('third paused note') && (await draftText()) === '', shown);
    check('paused rows: each has Resume, Edit and Remove, and Resume all is there once', await M.eval(`['paused-resume', 'paused-edit', 'paused-remove'].every((t) => document.querySelectorAll('[data-testid=' + t + ']').length === 3) && document.querySelectorAll('[data-testid=paused-resume-all]').length === 1`));
    // The CLI was handed them at send time and dropped them at the Stop: none of them was read.
    check('paused rows: nothing went by itself', !replayLog(p, 'first paused note') && !cl(p).some((x) => x.event === 'turn' && /paused note/.test(x.prompt)), cl(p).map((x) => x.event));

    await M.send('Page.reload', {});
    await until('window reloaded', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`), 15000);
    await openChat(p.id);
    check('paused rows: still there after a reload', await until('rows after reload', async () => (await rows()).length === 3, 8000).then(() => true, () => false), await rows());

    await click('paused-remove', 2);
    await until('removed', async () => (await paused(p)).length === 2, 8000);
    const undo = `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Undo')`;
    await until('the Undo notice', () => M.eval(`!!${undo}`), 5000);
    await M.eval(`${undo}.click()`);
    check('paused rows: Remove, then Undo brings it back in its place', await until('undone', async () => (await rows()).length === 3, 8000).then(async () => (await rows())[2].includes('third paused note'), () => false), await rows());

    await typeInto('my half draft');
    await click('paused-edit', 2);
    await until('edit moved', async () => (await paused(p)).length === 2, 8000);
    await sleep(300);
    const box = await draftText();
    check('paused rows: Edit puts that text in the box and keeps what was being typed', box.includes('my half draft') && box.includes('third paused note'), box);

    const since = Date.now();
    await click('paused-resume-all');
    await until('all sent', async () => (await paused(p)).length === 0 && userLog(p, 'second paused note') !== undefined, 30000);
    await calm(p);
    const read = cl(p).filter((x) => (x.event === 'user' || x.event === 'replay') && /paused note/.test(x.text));
    const after = cl(p).filter((x) => x.event === 'user' && x.t >= since && /paused note/.test(x.text)).map((x) => x.text);
    check('paused rows: Resume all sends them in order, each once, with no copy left', after.join('|') === 'first paused note|second paused note' && (await users(p, 'first paused note')).length === 1 && (await users(p, 'second paused note')).length === 1, { after, read });
    await M.send('Emulation.clearDeviceMetricsOverride', {});
  }
  if (process.env.SENDNOW_ONLY === 'paused') await pausedSection();

  // ---------- 0. IDX-1407: a message sent while a QUESTION card waits is never stuck behind it ----------
  // Owner, 25 Nov: a note typed while a question card waited was queued ("Queued · Needs you on the card") with no way to send it except
  // answering the card. Now the queued message says what it waits for and offers, at once, Skip the card and send now (the card is
  // dismissed, nothing is approved, the agent reads the message) and, for a one-question card, Use as the answer. With a question waiting,
  // the second Enter in the box skips the question and sends (approvals keep Send anyway, section 7).
  const viewport = async (width, height) => { await M.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(500); };
  const shotAt = async (name) => {
    for (const [w, h] of [[2576, 1449], [1440, 900]]) { await viewport(w, h); await M.eval(`document.querySelector('[data-queued]')?.scrollIntoView({ block: 'center' })`).catch(() => null); await sleep(300); await M.shot(join(OUT, `${name}-${w}.png`)).catch(() => null); }
    await M.send('Emulation.clearDeviceMetricsOverride', {}).catch(() => null);
  };
  const cardShown = (s) => M.eval(`!!document.querySelector('[data-permission-card="${s.id}"]')`);
  const maybe = (label, fn, ms) => until(label, fn, ms).then(() => true, () => false);
  if (process.env.SENDNOW_SKIP !== '1407') {
    const q = await chat();
    await host.call('approvals.focus', { windowId: first.id, focused: true, sessionId: q.id });
    await send(q, '!question which images');
    await until('question waits', async () => (await messages(q)).pendingPermissions.length === 1 && (await status(q)) === 'needs_you', 15000);
    await openChat(q.id);
    await until('question card in the window', () => cardShown(q), 15000);
    await send(q, 'ah wrong chat, I dropped info in', 'queue');
    await until('queued behind the question', () => userLog(q, 'ah wrong chat'), 8000);
    await until('queued row', () => M.eval(`!!document.querySelector('[data-queued]')`), 5000);
    await sleep(400);
    await shotAt('idx1407-queued');
    const line = await M.eval(`document.querySelector('[data-queued-state]')?.innerText ?? ''`);
    check('IDX-1407: the queued message names what it waits for (the question) and that it can go now', /^Queued · waits for your answer to the question/.test(line), line);
    const skip = await M.eval(`(() => { const b = document.querySelector('[data-queued-skip]'); if (!b) return null; const r = b.getBoundingClientRect(); return { vis: getComputedStyle(b).visibility, w: r.width, h: r.height, text: b.innerText }; })()`);
    check('IDX-1407: the queued message has a visible "Skip the card and send now" at once (no hover, no 30 s wait)', skip !== null && skip.vis === 'visible' && skip.w > 0 && skip.h > 0 && /Skip the card and send now/.test(skip.text), skip);
    check('IDX-1407: a one-question card also offers "Use as the answer" on the queued message', await M.eval(`!!document.querySelector('[data-queued-answer]')`));
    check('IDX-1407: nothing was answered or approved while it waited', !cl(q).some((x) => x.event === 'asked') && (await messages(q)).pendingPermissions.length === 1);
    await M.eval(`document.querySelector('[data-queued-skip]')?.click()`);
    const skipped = await maybe('promoted to now', () => cl(q).some((x) => x.event === 'now' && x.dismissed), 8000);
    await maybe('read', () => replayLog(q, 'ah wrong chat'), 8000);
    await maybe('calm', async () => ['idle', 'done'].includes(await status(q)), 15000);
    const qm = await messages(q);
    check('IDX-1407: Skip the card and send now: the card is dismissed (never answered or allowed) and the agent reads the message', skipped && qm.pendingPermissions.length === 0 && !cl(q).some((x) => x.event === 'asked' && x.behavior === 'allow') && !!replayLog(q, 'ah wrong chat'), cl(q).filter((x) => /now|asked|replay|cancel/.test(x.event)));
    check('IDX-1407: the message reached the CLI as Send now (priority now, origin human), read once, nothing left queued or handed back', cl(q).filter((x) => x.event === 'user' && x.text.startsWith('ah wrong chat')).at(-1)?.priority === 'now' && cl(q).filter((x) => x.event === 'replay' && x.text.startsWith('ah wrong chat')).length === 1 && (await queued(q)).length === 0 && (await paused(q)).length === 0);
    check('IDX-1407: the card is gone from the window and the message shows once', await maybe('card gone', async () => !(await cardShown(q)), 5000) && (await M.eval(`[...document.querySelectorAll('[data-testid=user-message]')].filter((b) => b.innerText.includes('ah wrong chat')).length`)) === 1);
    await shotAt('idx1407-after-skip');

    // Use as the answer, from the queued message.
    const qa = await chat();
    await host.call('approvals.focus', { windowId: first.id, focused: true, sessionId: qa.id });
    await send(qa, '!question which images');
    await until('question waits', async () => (await messages(qa)).pendingPermissions.length === 1, 15000);
    await openChat(qa.id);
    await until('card', () => cardShown(qa), 15000);
    await send(qa, 'the phone catalogue images', 'queue');
    await until('queued row', () => M.eval(`!!document.querySelector('[data-queued-answer]')`), 5000).catch(() => null);
    await M.eval(`document.querySelector('[data-queued-answer]')?.click()`);
    const answered = await maybe('answered', () => cl(qa).some((x) => x.event === 'asked'), 8000);
    await maybe('calm', async () => ['idle', 'done'].includes(await status(qa)), 15000);
    const asked = cl(qa).find((x) => x.event === 'asked');
    check('IDX-1407: Use as the answer: the question is answered with the queued text (allow + answers), nothing else approved', answered && asked?.behavior === 'allow' && JSON.stringify(asked.answers ?? {}).includes('the phone catalogue images'), asked);
    check('IDX-1407: ...and the queued copy was withdrawn (the agent does not read it a second time), nothing left queued', !replayLog(qa, 'the phone catalogue') && (await queued(qa)).length === 0 && (await paused(qa)).length === 0);

    // The message box: with a QUESTION waiting, the second Enter skips the question and sends now.
    const qb = await chat();
    await host.call('approvals.focus', { windowId: first.id, focused: true, sessionId: qb.id });
    await send(qb, '!question which images');
    await until('question waits', async () => (await messages(qb)).pendingPermissions.length === 1, 15000);
    await openChat(qb.id);
    await until('card', () => cardShown(qb), 15000);
    await typeInto('forget that, look at the logs');
    await press('Enter');
    const bar = await maybe('choice bar', () => M.eval(`!!document.querySelector('[data-testid=send-choice]')`), 5000);
    await shotAt('idx1407-choice');
    await viewport(1440, 900);
    const words = await M.eval(`(() => { const t = document.querySelector('[data-testid=send-choice] > span'); return t ? Math.round(t.getBoundingClientRect().width) : 0; })()`);
    await M.send('Emulation.clearDeviceMetricsOverride', {}).catch(() => null);
    check('IDX-1407 box: at 1440 wide the choice bar keeps its words readable (at least 240 px wide; the buttons wrap instead)', words >= 240, { words });
    check('IDX-1407 box: Enter with a question waiting asks first; nothing sent; the primary (Enter) choice is Skip the question and send now', bar && !userLog(qb, 'forget that') && (await M.eval(`document.querySelector('[data-testid=send-choice] [data-choice=skip-card]')?.getAttribute('data-enter') === 'true'`)));
    await press('Enter');
    const sentNow = await maybe('sent', () => userLog(qb, 'forget that'), 8000);
    await maybe('dismissed', () => cl(qb).some((x) => x.event === 'now' && x.dismissed), 8000);
    check('IDX-1407 box: the second Enter sends now: the question is dismissed (not answered) and the message is read', sentNow && userLog(qb, 'forget that')?.priority === 'now' && cl(qb).some((x) => x.event === 'now' && x.dismissed) && !cl(qb).some((x) => x.event === 'asked' && x.behavior === 'allow'), cl(qb).filter((x) => /now|asked|user/.test(x.event)));
    await maybe('calm', async () => ['idle', 'done'].includes(await status(qb)), 15000);
    // Leave the project as the later sections expect it: their new chats must still be within the sidebar's per-project list.
    for (const x of [q, qa, qb]) await host.call('session.archive', { id: x.id }).catch(() => null);
  }
  if (!['1407', 'paused'].includes(process.env.SENDNOW_ONLY)) {

  // ---------- 1. Send: read in the same turn ----------
  const a = await chat();
  await send(a, '!long step');
  await until('tool running', () => cl(a).some((e) => e.event === 'turn') && status(a).then((s) => s === 'working'));
  const ta = Date.now();
  await send(a, 'also add tests', 'queue');
  const q1 = await queued(a);
  check('Send mid-turn: it shows as a queued message held by the agent, sent as "next"', q1.length === 1 && q1[0].queuedAs === 'next' && q1[0].heldBy === 'cli' && textOf(q1[0]) === 'also add tests', q1);
  check('Send mid-turn: the CLI got it with priority next, not now', userLog(a, 'also add tests')?.priority === 'next', userLog(a, 'also add tests'));
  await turnEnded(a);
  await calm(a);
  const endA = cl(a).find((e) => e.event === 'end');
  check('Send: read at the tool boundary of the SAME turn (one result for both messages)', endA?.how === 'done' && endA.folded.length === 1 && cl(a).filter((e) => e.event === 'end').length === 1 && cl(a).filter((e) => e.event === 'turn').length === 1, endA);
  check('Send: it waited for the running tool, which finished (nothing killed)', cl(a).some((e) => e.event === 'tool' && e.how === 'finished') && !cl(a).some((e) => e.how === 'killed') && replayLog(a, 'also add tests').t - ta >= TOOL_MS - 2500, { waited: replayLog(a, 'also add tests').t - ta });
  check('Send: once the agent read it the queued flag is gone and nothing is waiting', (await queued(a)).length === 0 && (await messages(a)).messages.filter((m) => m.role === 'user' && textOf(m) === 'also add tests').length === 1);
  check('Send: the chat ended done, no "Stopped by you" row', (await status(a)) === 'done' && !(await messages(a)).messages.some((m) => m.parts.some((p) => p.type === 'notice' && p.kind === 'stopped')));

  // ---------- 2. Send now ----------
  const b = await chat();
  // The partial is broadcast, not stored, until the reply finishes. It can only be on screen in this chat.
  await openChat(b.id);
  await send(b, '!stream write a lot');
  await until('stream turn', () => cl(b).some((e) => e.event === 'turn'));
  // Words on screen: the reply is visible in the chat, or already stored. A partial may be on screen before the host keeps it.
  await until('words on screen', async () => {
    const stored = (await messages(b)).messages.some((m) => m.role === 'assistant' && textOf(m).length > 0);
    const shown = await M.eval(`/a long wri|a long written/.test(document.body.innerText)`);
    return stored || shown ? true : null;
  }, 8000);
  const tb = Date.now();
  await send(b, 'change of plan', 'now');
  await until('cut in', () => replayLog(b, 'change of plan'), 6000);
  check('Send now while a reply is being written: cut in at once (seconds before the reply would have ended)', replayLog(b, 'change of plan').t - tb < 3500 && userLog(b, 'change of plan')?.priority === 'now' && cl(b).some((e) => e.event === 'now' && e.cut), { took: replayLog(b, 'change of plan').t - tb });
  await calm(b);
  check('Send now: the work written so far stays and the message was answered next', (await messages(b)).messages.some((m) => m.role === 'assistant' && /a long wri/.test(textOf(m))) && (await messages(b)).messages.some((m) => m.role === 'assistant' && /fake reply to: change of plan/.test(textOf(m))));
  check('Send now: the chat is not marked "Stopped by you"', !(await messages(b)).messages.some((m) => m.parts.some((p) => p.type === 'notice' && p.kind === 'stopped')));

  const c = await chat();
  await send(c, '!long step');
  await until('tool running', () => cl(c).some((e) => e.event === 'turn'));
  const tc = Date.now();
  await send(c, 'now please', 'now');
  const qc = await queued(c);
  // IDX-689: with the step moved to the background the agent may take it within milliseconds, before this read: then it is simply not queued any more.
  check('Send now during a tool: shown as "sending now" until the agent takes it', (qc.length === 1 && qc[0].queuedAs === 'now') || (qc.length === 0 && !!replayLog(c, 'now please')), qc);
  await until('taken', () => replayLog(c, 'now please'), 15000);
  // The end line is written in the same turn, just after the replay line. A poll can see the replay before that line lands.
  const endedDone = await until('same turn ended done', () => cl(c).find((e) => e.event === 'end')?.how === 'done' ? true : null, 8000).then(() => true, () => false);
  // IDX-689: sent as the person's own message (origin human), Send now moves the running shell command to the background (it keeps running
  // and reports when done) and the message is read at once in the same turn, instead of waiting for the command.
  check('Send now during a tool: sent as the person\'s message (origin human); the tool is moved to the background, not killed; read at once in the same turn', endedDone && userLog(c, 'now please')?.origin === 'human' && cl(c).some((e) => e.event === 'tool' && e.how === 'backgrounded') && !cl(c).some((e) => e.how === 'killed') && replayLog(c, 'now please').t - tc < 3000, { took: replayLog(c, 'now please').t - tc, endedDone, origin: userLog(c, 'now please')?.origin ?? null, how: cl(c).filter((e) => e.event === 'tool').map((e) => e.how) });
  await until('the backgrounded step still finishes', () => cl(c).some((e) => e.event === 'bg-done'), TOOL_MS + 5000).then(() => check('Send now during a tool: the step moved to the background still ran to its end', cl(c).some((e) => e.event === 'bg-done')), () => check('Send now during a tool: the step moved to the background still ran to its end', false));
  await calm(c);

  // ---------- 3. Redirect, withdraw ----------
  const d = await chat();
  await send(d, '!long step');
  await until('tool running', () => cl(d).some((e) => e.event === 'turn'));
  const td = Date.now();
  await host.call('session.interrupt', { id: d.id, redirect: true });
  await send(d, 'stop that, do this instead', 'redirect');
  await until('redirect taken', () => replayLog(d, 'stop that'), 8000);
  check('Redirect: the running tool is killed at once and the message runs next', cl(d).some((e) => e.event === 'tool' && e.how === 'killed') && replayLog(d, 'stop that').t - td < 3500, { took: replayLog(d, 'stop that').t - td });
  await calm(d);
  check('Redirect is not a Stop: no "Stopped by you" row', !(await messages(d)).messages.some((m) => m.parts.some((p) => p.type === 'notice' && p.kind === 'stopped')));

  const e = await chat();
  await send(e, '!long step');
  await until('tool running', () => cl(e).some((x) => x.event === 'turn'));
  const { messageId } = await send(e, 'oops not this');
  const w = await host.call('session.cancelQueued', { id: e.id, messageId });
  check('a queued message can be withdrawn (the X) while the agent has not read it', w.cancelled === true && (await queued(e)).length === 0, w);
  await turnEnded(e);
  check('a withdrawn message is never read and never paused', cl(e).find((x) => x.event === 'end')?.folded.length === 0 && (await paused(e)).length === 0);
  await calm(e);

  // ---------- 3b. reorder the queue (ticket 340): only when asked; the agent reads them in the new order ----------
  const rg = await chat();
  await send(rg, '!long step');
  await until('tool running', () => cl(rg).some((x) => x.event === 'turn'));
  const ra = (await send(rg, 'first A')).messageId;
  const rb = (await send(rg, 'then B')).messageId;
  const rc = (await send(rg, 'last C')).messageId;
  const before = (await queued(rg)).map((m) => m.parts.map((p) => p.text ?? '').join(''));
  check('reorder: queued messages start in the order they were sent', before.join('|') === 'first A|then B|last C', before);
  const moved = await host.call('session.reorderQueued', { id: rg.id, order: [rc, ra, rb] });
  const after = (await queued(rg)).map((m) => m.parts.map((p) => p.text ?? '').join(''));
  check('reorder: the queue shows the new order, nothing lost or doubled', after.join('|') === 'last C|first A|then B' && moved.order.length === 3 && moved.read.length === 0, { after, moved });
  check('reorder: the agent cancelled the moved ones (the CLI queue is rebuilt, not just the screen)', cl(rg).filter((x) => x.event === 'cancel' && x.cancelled === true).length === 3);
  const notBack = (await paused(rg)).length === 0;
  check('reorder: a moved message is not handed back as lost', notBack);
  const same = await host.call('session.reorderQueued', { id: rg.id, order: moved.order });
  check('reorder: the same order changes nothing', JSON.stringify(same.order) === JSON.stringify(moved.order) && cl(rg).filter((x) => x.event === 'cancel').length === 3, same);
  await turnEnded(rg);
  const readOrder = cl(rg).find((x) => x.event === 'end')?.folded ?? [];
  check('reorder: the agent reads them in the new order', readOrder.join('|') === 'last C|first A|then B', readOrder);
  await calm(rg);

  // ---------- 3c. IDX-1626: two messages with different pictures, sent together, stay two messages ----------
  // The report: message A (text + 6 pictures) and B (text + 2) were queued, then sent now: the agent got ONE message "A --- B" with all 8 pictures.
  {
    const png = (n) => { const b = Buffer.alloc(n, 7); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); return b; };
    const pic = (name, n) => { const f = join(DIR, `${name}.png`); writeFileSync(f, png(n)); return f; };
    const sizeA = [120, 121, 122], sizeB = [300, 301];
    const picsA = sizeA.map((n, i) => pic(`a${i}`, n)), picsB = sizeB.map((n, i) => pic(`b${i}`, n));
    const b64 = (n) => Math.ceil(n / 3) * 4;
    const ctrlEnterQueue = async (s) => {
      await openChat(s.id);
      await until('message box ready', () => M.eval(`!!document.querySelector('textarea[aria-label=Message]')`), 5000);
      await M.eval(`document.querySelector('textarea[aria-label=Message]').focus()`);
      await press('Enter', CTRL);
    };
    const users = async (s) => (await messages(s)).messages.filter((m) => m.role === 'user' && !m.queued);
    const imgs = (m) => m.parts.filter((p) => p.type === 'image').length;
    const mx = await chat('claude', 'bypass');
    await send(mx, '!long step');
    await until('tool running', () => cl(mx).some((x) => x.event === 'turn'));
    await host.call('session.send', { id: mx.id, input: { text: 'text A first', images: picsA } });
    await host.call('session.send', { id: mx.id, input: { text: 'text B second', images: picsB } });
    await until('both queued', async () => (await queued(mx)).length === 2, 8000);
    await ctrlEnterQueue(mx);
    await until('both read', () => replayLog(mx, 'text A first') && replayLog(mx, 'text B second'), 15000);
    // Each was first queued (priority next), withdrawn, and sent again by itself: the last of each is what the agent read.
    const lastUser = (t) => cl(mx).filter((e) => e.event === 'user' && e.text.startsWith(t)).at(-1);
    const ua = lastUser('text A first'), ub = lastUser('text B second');
    check('IDX-1626 claude: the CLI got two user messages, A then B, A as Send now, B right behind it (not one joined message)', ua && ub && ua.t < ub.t && ua.priority === 'now' && (ub.priority === 'now' || ub.priority === null) && !cl(mx).some((x) => x.event === 'merged'), cl(mx).filter((x) => x.event === 'user' || x.event === 'merged').map((x) => [x.event, x.text, x.priority, x.origin, x.t]));
    check('IDX-1626 claude: each message carries only its own pictures (3 and 2, their own sizes)', JSON.stringify(ua?.pics) === JSON.stringify(sizeA.map(b64)) && JSON.stringify(ub?.pics) === JSON.stringify(sizeB.map(b64)), { a: ua?.pics, b: ub?.pics });
    const rows = (await users(mx)).slice(-2);
    check('IDX-1626 claude: the thread has two rows, A then B, with 3 and 2 picture chips', rows.length === 2 && textOf(rows[0]) === 'text A first' && textOf(rows[1]) === 'text B second' && imgs(rows[0]) === 3 && imgs(rows[1]) === 2, rows.map((m) => [textOf(m), imgs(m)]));
    const bubbles = await M.eval(`[...document.querySelectorAll('[data-testid=user-message]')].filter((b) => /text [AB] (first|second)/.test(b.innerText)).map((b) => b.innerText.replace(/\s+/g, ' ').slice(0, 60))`);
    check('IDX-1626 claude: the window shows two bubbles, none holding both texts', bubbles.length === 2 && !bubbles.some((t) => /text A first/.test(t) && /text B second/.test(t)), bubbles);
    check('IDX-1626 claude: nothing stopped, nothing handed back', !(await messages(mx)).messages.some((m) => m.parts.some((p) => p.type === 'notice' && p.kind === 'stopped')) && (await paused(mx)).length === 0);
    await turnEnded(mx);
    await calm(mx);
    if (geminiAcct) {
      const gx = await chat('gemini', 'ask');
      await send(gx, '!hold a long job');
      await until('gemini turn', () => gl(gx).some((x) => x.event === 'prompt'), 15000);
      await host.call('session.send', { id: gx.id, input: { text: 'gem text A', images: picsA } });
      await host.call('session.send', { id: gx.id, input: { text: 'gem text B', images: picsB } });
      await until('gemini held both', async () => (await queued(gx)).length === 2, 8000);
      await ctrlEnterQueue(gx);
      await until('gemini got the bundle', () => gl(gx).filter((x) => x.event === 'prompt').length === 2, 30000);
      const pr = gl(gx).filter((x) => x.event === 'prompt')[1];
      const kinds = (pr.blocks ?? []).map((b) => (b.type === 'text' ? (/Message 1 of 2/.test(b.text) ? 'm1' : /Message 2 of 2/.test(b.text) ? 'm2' : 'text') : b.type));
      check('IDX-1626 gemini: one input per turn: message 1 and its 3 pictures, then message 2 and its 2 pictures, no bare separator', JSON.stringify(kinds) === JSON.stringify(['m1', 'image', 'image', 'image', 'm2', 'image', 'image']) && gl(gx).filter((x) => x.event === 'prompt_rejected').length === 0, { kinds, blocks: pr.blocks });
      const grows = (await users(gx)).slice(-2);
      check('IDX-1626 gemini: the thread still has two rows with their own pictures', grows.length === 2 && textOf(grows[0]) === 'gem text A' && textOf(grows[1]) === 'gem text B' && imgs(grows[0]) === 3 && imgs(grows[1]) === 2, grows.map((m) => [textOf(m), imgs(m)]));
      await host.call('session.release', { id: gx.id }).catch(() => null);
    } else check('IDX-1626 gemini: account present', false);
  }

  // ---------- 4. blocked by an approval ----------
  const f = await chat();
  await host.call('approvals.focus', { windowId: first.id, focused: true, sessionId: f.id });
  await send(f, '!ask run something');
  await until('card waits', async () => (await messages(f)).pendingPermissions.length === 1 && (await status(f)) === 'needs_you', 15000);
  await send(f, 'use the staging folder', 'queue');
  await sleep(600);
  const fm = await messages(f);
  check('approval waiting + a typed message: it waits queued behind the card, and nothing was approved by typing', fm.pendingPermissions.length === 1 && fm.messages.filter((m) => m.queued).length === 1 && !cl(f).some((x) => x.event === 'asked') && (await status(f)) === 'needs_you', { pending: fm.pendingPermissions.length });
  await host.call('session.answerPermission', { id: f.id, permissionId: fm.pendingPermissions[0].id, decision: 'allow' });
  await turnEnded(f);
  await calm(f);
  const endF = cl(f).find((x) => x.event === 'end');
  check('after the user answers, the agent reads the message in the same turn (it was held, not lost)', cl(f).find((x) => x.event === 'asked')?.behavior === 'allow' && endF.folded.length === 1 && (await queued(f)).length === 0, endF);

  const g = await chat();
  await host.call('approvals.focus', { windowId: first.id, focused: true, sessionId: g.id });
  await send(g, '!ask run something');
  await until('card waits', async () => (await messages(g)).pendingPermissions.length === 1, 15000);
  await send(g, 'skip that and do this', 'now');
  await until('message taken', () => replayLog(g, 'skip that'), 8000);
  await calm(g);
  const gm = await messages(g);
  check('Send now with an approval waiting: the card is dismissed (never allowed) and the message runs next', gm.pendingPermissions.length === 0 && cl(g).some((x) => x.event === 'now' && x.dismissed) && !cl(g).some((x) => x.event === 'asked' && x.behavior === 'allow'), cl(g).filter((x) => /now|asked/.test(x.event)));

  // ---------- 4b. stopped chat ----------
  await host.call('session.release', { id: a.id });
  await until('chat released', async () => (await status(a)) !== 'working' ? true : null, 8000);
  const startsBefore = cl(a).filter((x) => x.event === 'start').length;
  await send(a, 'back again', 'now');
  await until('resumed and answered', async () => (await messages(a)).messages.some((m) => m.role === 'assistant' && /back again/.test(textOf(m))), 20000);
  check('a stopped chat is resumed first, then the message is sent (no error, nothing lost)', cl(a).filter((x) => x.event === 'start').length === startsBefore + 1 && !['error'].includes(await status(a)));

  // ---------- 5. nothing is ever lost ----------
  // ticket 1878: the host keeps the message in the chat, paused; the window never puts it in the box.
  const h = await chat();
  await send(h, '!long step');
  await until('tool running', () => cl(h).some((x) => x.event === 'turn'));
  await send(h, 'IMPORTANT: use staging');
  process.kill(cl(h).filter((x) => x.event === 'start').at(-1).pid, 'SIGKILL');
  await until('paused', async () => (await paused(h)).length === 1, 15000);
  const [kept] = await paused(h);
  check('the CLI died with a message unread: it stays in the chat, paused, with the text and a reason', textOf(kept) === 'IMPORTANT: use staging' && /stopped|closed|exited/.test(kept.paused.reason), kept);
  await openChat(h.id);
  check('...and the chat shows the paused row, the box stays empty', await until('paused row', () => M.eval(`!!document.querySelector('[data-testid=paused-message]')`), 6000).then(async () => (await draftText()) === '', () => false), await draftText());

  const i = await chat();
  await send(i, '!long step');
  await until('tool running', () => cl(i).some((x) => x.event === 'turn'));
  await send(i, 'survive the crash');
  const queuedAtCrash = (await queued(i)).length;
  // The whole app dies (SIGKILL): nothing gets to clean up.
  try { host.close(); events.close(); } catch { /* gone */ }
  run.app.kill('SIGKILL');
  await until('app killed', () => (run.app.exitCode !== null || run.app.signalCode !== null) ? true : null, 4000, 50);
  run.dropAfterCrash(); // frees the page server (the app is already gone)
  killLeftovers(DIR);
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready again', () => host.call('host.ping', {}).then(() => true), 20000);
  first = await until('first window again', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await until('window ready again', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  await openChat(i.id);
  check('the app was killed with a message unread: after the relaunch it is a paused row in that chat (nothing silently dropped)', queuedAtCrash === 1 && await until('paused row after relaunch', () => M.eval(`(document.querySelector('[data-testid=paused-message]')?.textContent ?? '').includes('survive the crash')`), 15000).then(() => true, () => false), { paused: await paused(i), queuedAtCrash });
  check('...and the box was not filled', (await draftText()) === '', await draftText());

  await pausedSection();

  // ---------- 6. Gemini ----------
  if (geminiAcct) {
    const gm1 = await chat('gemini', 'ask');
    await send(gm1, '!hold a long job');
    await until('gemini turn', () => gl(gm1).some((x) => x.event === 'prompt'), 15000);
    await send(gm1, 'and then this');
    await until('gemini held the follow-up', async () => (await queued(gm1)).length === 1, 8000);
    const held = await queued(gm1);
    check('Gemini: a message sent mid-turn is held by the app ("held until the turn ends"), not pushed to the CLI', held.length === 1 && held[0].heldBy === 'host' && gl(gm1).filter((x) => x.event === 'prompt').length === 1, { held: held.length, prompts: gl(gm1).filter((x) => x.event === 'prompt').length });
    const refused = await send(gm1, 'right now', 'now').then(() => null, (err) => String(err.message));
    check('Gemini: Send now is refused with the plain reason, nothing faked as sent', /Gemini can't take a message while it works/.test(refused ?? ''), refused);
    // ticket 1878: a plain stop keeps the held message in the chat, paused; it is not sent after the stop.
    await host.call('session.interrupt', { id: gm1.id });
    await until('gemini message paused', async () => (await paused(gm1)).length === 1, 8000);
    const gback = await paused(gm1);
    check('Gemini: a plain stop keeps the held message in the chat, paused (text kept), it is not sent after the stop', textOf(gback[0]) === 'and then this', gback);
    await calm(gm1);
    await until('gemini queue empty after stop', async () => (await queued(gm1)).length === 0, 8000);
    check('Gemini: ...the CLI never got it, nothing left waiting', gl(gm1).filter((x) => x.event === 'prompt').length === 1 && (await queued(gm1)).length === 0, { prompts: gl(gm1).filter((x) => x.event === 'prompt').length });
    // IDX-955: the held message still goes out after a turn that ENDS normally (no stop): the fake turn ends by itself after FAKE_HOLD_MS.
    const gm2 = await chat('gemini', 'ask');
    await send(gm2, '!hold a second job');
    await until('gemini turn 2', () => gl(gm2).some((x) => x.event === 'prompt'), 15000);
    await send(gm2, 'and then this');
    await until('gemini held the second follow-up', async () => (await queued(gm2)).length === 1, 8000);
    check('Gemini: a second message mid-turn is held by the app', (await queued(gm2)).length === 1 && gl(gm2).filter((x) => x.event === 'prompt').length === 1);
    await until('held message goes after the turn ends', () => gl(gm2).filter((x) => x.event === 'prompt').length === 2, 60000);
    const prompts = gl(gm2).filter((x) => x.event === 'prompt');
    check('Gemini: it reached the CLI only after the turn ended by itself (it never aborted a running prompt)', prompts[1].text.startsWith('and then this') && prompts[1].abortedPrevious === false, prompts);
    await calm(gm2);
    check('Gemini: nothing left waiting; the message is in the transcript once', (await queued(gm2)).length === 0 && (await messages(gm2)).messages.filter((m) => m.role === 'user' && textOf(m) === 'and then this').length === 1);
  } else check('Gemini account present', false);

  // ---------- 7. the window ----------
  const live = await chat();
  await host.call('approvals.focus', { windowId: first.id, focused: true, sessionId: live.id });
  // A chat with no message yet is not listed in the sidebar: send first, then open it (it is working, so it is listed).
  await send(live, '!long step');
  await openChat(live.id);
  // The mid-turn hint row was removed so the composer stays one line. Stop is the sign the turn is running. The next checks prove Enter and ⌃↵.
  const stopShown = () => M.eval(`[...document.querySelectorAll('button')].some((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim() === 'Stop')`);
  await until('working in the window', stopShown, 10000);
  check('window: while a turn runs Stop stays in the composer and the old hint row is not repeated', (await stopShown()) && !(await M.eval(`!!document.querySelector('[data-send-hint]')`)));
  await typeInto('from the window');
  // IDX-1579: two round buttons (Send, Stop); Send now and Correct course are rows of the Send button's menu (right-click).
  check('window: with typed text the send group has exactly two buttons, Send and Stop, and no separate Send now button', await M.eval(`(() => { const b = [...document.querySelectorAll('[data-actions] button')].map((x) => x.getAttribute('aria-label')); return b.length === 2 && b[0] === 'Send' && b[1] === 'Stop' && !document.querySelector('button[aria-label="Send now"]'); })()`));
  await M.eval(`document.querySelector('[data-actions] [data-send]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
  check('window: right-click on Send opens a menu with Send now (enabled)', await until('send menu', () => M.eval(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].some((i) => /^Send now/.test(i.textContent.trim()) && i.getAttribute('aria-disabled') !== 'true')`), 4000).then(() => true, () => false));
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await M.eval(`document.querySelector('textarea[aria-label=Message]').focus()`);
  await press('Enter', CTRL);
  await until('window ⌃↵ reached the CLI as now', () => userLog(live, 'from the window'), 8000);
  check('window: ⌃↵ sends now (priority now) and empties the box', userLog(live, 'from the window').priority === 'now' && (await M.eval(`document.querySelector('textarea[aria-label=Message]').value`)) === '');
  await calm(live);

  const ask = await chat();
  await host.call('approvals.focus', { windowId: first.id, focused: true, sessionId: ask.id });
  await send(ask, '!ask run something');
  await openChat(ask.id);
  await until('card in the window', () => M.eval(`!!document.querySelector('[data-permission-card]')`), 15000);
  await typeInto('use staging please');
  await press('Enter');
  await until('choice bar', () => M.eval(`!!document.querySelector('[data-testid=send-choice]')`), 5000);
  await until('keyboard stayed in the box', () => M.eval(`document.activeElement === document.querySelector('textarea[aria-label=Message]') && document.querySelector('textarea[aria-label=Message]').value === 'use staging please'`), 4000);
  check('window: Enter with a card waiting asks first; nothing was sent, the text and the keyboard stay in the box', !userLog(ask, 'use staging') && (await M.eval(`document.querySelector('textarea[aria-label=Message]').value`)) === 'use staging please' && (await M.eval(`document.activeElement === document.querySelector('textarea[aria-label=Message]')`)));
  await press('Enter');
  await until('queued behind the card', () => userLog(ask, 'use staging'), 8000);
  check('window: a second Enter is "Send anyway": queued as next, the card still waits, nothing approved', userLog(ask, 'use staging').priority === 'next' && (await messages(ask)).pendingPermissions.length === 1 && !cl(ask).some((x) => x.event === 'asked'));
  // The row uses SENDING.state.waitingCard: the message stays queued until the card is answered, or Skip the card and send now on it (IDX-1407).
  check('window: the queued message says it waits for the answer on the card', await until('state line', () => M.eval(`document.querySelector('[data-queued-state]')?.innerText ?? null`), 5000).then((t) => /Queued · waits for your answer on the card/.test(t), () => false));
  check('IDX-1407 window: behind an approval the queued message offers Skip the card and send now, not Use as the answer', await M.eval(`!!document.querySelector('[data-queued-skip]') && !document.querySelector('[data-queued-answer]')`));
  await host.call('session.answerPermission', { id: ask.id, permissionId: (await messages(ask)).pendingPermissions[0].id, decision: 'deny' });
  await calm(ask);
  check('window: after the answer the message is "Seen" and nothing is left queued', await until('seen', () => M.eval(`!!document.querySelector('[data-seen]')`), 8000).then(() => true, () => false) && (await queued(ask)).length === 0);

  if (geminiAcct) {
    const gem = await chat('gemini', 'ask');
    await send(gem, '!hold another job');
    await openChat(gem.id);
    await until('gemini turn in the window', stopShown, 10000);
    check('window: Gemini shows Stop and no Send now button while a turn runs (IDX-1579: its menu row is dimmed)', (await stopShown()) && !(await M.eval(`!!document.querySelector('button[aria-label="Send now"]')`)));
    await host.call('session.interrupt', { id: gem.id });
  }

  // ---------- 8. IDX-689: a message waiting behind ONE long shell command (Rahul, 28 Oct 02:43: "my queued message don't get fed") ----------
  // Rahul's chat: a background researcher sub-agent, then one long Bash with Claude's description. "status and eta??" sent with plain Enter.
  {
    const KOKORO_MS = 50000;
    const k = await chat('claude', 'bypass');
    await send(k, `!kokoro:${KOKORO_MS}:120000 make the video`);
    await until('long step running', () => cl(k).some((e) => e.event === 'turn') && status(k).then((x) => x === 'working'));
    await openChat(k.id);
    await until('message box ready', () => M.eval(`!!document.querySelector('textarea[aria-label=Message]')`), 5000);
    const ask = 'status and eta?? where you time being spent?';
    await typeInto(ask);
    const tk = Date.now();
    await press('Enter');
    await until('reached the CLI', () => userLog(k, 'status and eta'), 8000);
    const got = userLog(k, 'status and eta');
    check('IDX-689 fact: IDX holds nothing; the message reaches the CLI at once (priority next, origin human)', got.t - tk < 3000 && got.priority === 'next' && got.origin === 'human' && got.turnRunning === true, { ms: got.t - tk, got });
    // Fail as soon as the CLI reads it. A fixed 4 s both waits when it already leaked and misses a late read.
    let heldQuiet = 0;
    const held = await until('send stays unread while the shell runs', () => {
      if (replayLog(k, 'status and eta')) return 'read';
      heldQuiet += 1;
      return heldQuiet >= 6 ? 'unread' : null;
    }, 8000, 200);
    check('IDX-689 fact (CLI rule, documented): a Send message is not read while the one shell command runs', held === 'unread' && !replayLog(k, 'status and eta'));
    const line = await until('state line', () => M.eval(`document.querySelector('[data-queued-state]')?.innerText ?? null`), 5000);
    // The running step is already the status line, so the queue says Queued once; the step and its time are the line's hover text (TranscriptRow).
    const why = await M.eval(`document.querySelector('[data-queued-state]')?.getAttribute('aria-description') ?? ''`);
    check('IDX-689 window: the queued line says Queued; its hover text names the step it waits for and its time', line === 'Queued' && /waits for the current step: Install local Kokoro TTS into a venv and retry the test line · \d+s/.test(why), { line, why });
    const card = await M.eval(`(() => { const c = document.querySelector('[data-status-answer]'); return c ? { text: c.innerText, step: c.querySelector('[data-status-row="Current step"]')?.innerText ?? null } : null; })()`);
    check('IDX-689 window: the status question gets IDX\'s own answer at once (current step and time), no interrupt', card !== null && /Install local Kokoro TTS/.test(card.step ?? '') && /still goes to the agent/.test(card.text) && !cl(k).some((e) => e.event === 'interrupt'), card);
    const heldBox = await M.eval(`(() => { const b = document.querySelector('[data-queued-now]'); if (!b) return null; const r = b.getBoundingClientRect(); return { state: b.dataset.queuedNow, vis: getComputedStyle(b).visibility, w: r.width, h: r.height, top: Math.round(b.closest('[data-queued]').getBoundingClientRect().top) }; })()`);
    check('IDX-689 window: Send now holds its place, invisible, before 30 s', heldBox?.state === 'held' && heldBox.vis === 'hidden' && heldBox.w > 0, heldBox);
    await M.shot(join(OUT, 'idx689-waiting.png')).catch(() => null);
    await until('Send now shown after 30 s', () => M.eval(`document.querySelector('[data-queued-now]')?.dataset.queuedNow === 'shown'`), 40000, 500);
    const shownBox = await M.eval(`(() => { const b = document.querySelector('[data-queued-now]'); const r = b.getBoundingClientRect(); return { vis: getComputedStyle(b).visibility, w: r.width, h: r.height, top: Math.round(b.closest('[data-queued]').getBoundingClientRect().top), at: Date.now() }; })()`);
    check('IDX-689 window: after ~30 s Send now is a visible button on the message; nothing moved when it appeared', shownBox.vis === 'visible' && shownBox.w === heldBox.w && shownBox.h === heldBox.h && shownBox.top === heldBox.top, { heldBox, shownBox, waitedMs: shownBox.at - tk });
    check('IDX-689 fact: still not read while the step runs (30 s in)', !replayLog(k, 'status and eta'));
    await M.shot(join(OUT, 'idx689-sendnow-shown.png')).catch(() => null);
    const tn = Date.now();
    await M.eval(`document.querySelector('[data-queued-now]').click()`);
    await until('read after Send now', () => replayLog(k, 'status and eta'), 8000);
    const promoted = cl(k).filter((e) => e.event === 'user' && e.text.startsWith('status and eta')).at(-1);
    check('IDX-689: Send now on the message: the CLI gets it as now (origin human) and reads it at once', promoted?.priority === 'now' && promoted.origin === 'human' && replayLog(k, 'status and eta').t - tn < 3000, { ms: replayLog(k, 'status and eta').t - tn, promoted });
    check('IDX-689: the long step was moved to the background, never killed; no stop, no confirm', cl(k).some((e) => e.event === 'tool' && e.how === 'backgrounded') && !cl(k).some((e) => e.how === 'killed' || e.event === 'interrupt') && !(await M.eval(`!!document.querySelector('[role=alertdialog]')`)));
    check('IDX-689: the message was cancelled once in the CLI queue and pushed again, read exactly once', cl(k).filter((e) => e.event === 'cancel' && e.cancelled).length === 1 && cl(k).filter((e) => e.event === 'replay' && e.text.startsWith('status and eta')).length === 1);
    await calm(k);
    check('IDX-689: nothing left queued, nothing handed back, no "Stopped by you"', (await queued(k)).length === 0 && (await paused(k)).length === 0 && !(await messages(k)).messages.some((m) => m.parts.some((p) => p.type === 'notice' && p.kind === 'stopped')));
    // The turn has ended but the background sub-agent and the moved shell command still run (the main loop is idle).
    check('IDX-689 fact: after the turn, the sub-agent still runs (bg-research not done)', !cl(k).some((e) => e.event === 'bg-done' && e.task === 'bg-research'));
    const tb2 = Date.now();
    await send(k, 'one more thing');
    await until('read while the sub-agent runs on', () => replayLog(k, 'one more thing'), 8000);
    check('IDX-689 fact: with only background work left, a new message is read at once as a new turn (not held)', replayLog(k, 'one more thing').t - tb2 < 3000 && !cl(k).some((e) => e.event === 'bg-done' && e.task === 'bg-research'), { ms: replayLog(k, 'one more thing').t - tb2 });
    await calm(k);
  }

  // ---------- 8b. IDX-689: without Send now a message is read when the step ends, in the same turn (not at turn end, not never) ----------
  {
    const n = await chat();
    await send(n, '!long:6000 one step');
    await until('tool running', () => cl(n).some((e) => e.event === 'turn'));
    await send(n, 'status?');
    await turnEnded(n);
    const endN = cl(n).find((e) => e.event === 'end');
    const toolEnd = cl(n).find((e) => e.event === 'tool' && e.how === 'finished');
    check('IDX-689 fact: plain Send is read right when the running tool ends, inside that turn', endN?.folded.length === 1 && toolEnd && replayLog(n, 'status?').t - toolEnd.t < 1000 && cl(n).filter((e) => e.event === 'turn').length === 1, { endN, gap: toolEnd && replayLog(n, 'status?').t - toolEnd.t });
    await calm(n);
  }

  // ---------- 9. IDX-739: the mid-run guarantee, the wait guard and the reply shape (fake CLI plays the CLI's hooks) ----------
  {
    const noteTitle = 'Asked the agent to answer your message sent mid-run.';
    const notes = async (s) => (await messages(s)).messages.filter((m) => m.parts.some((p) => p.type === 'notice' && p.title === noteTitle));
    // 9a. read mid-run, no reply text after it: the Stop hook asks once
    const u = await chat();
    await send(u, '!midrun:3000 step');
    await until('tool running', () => cl(u).some((e) => e.event === 'turn'));
    await send(u, 'is the build green?');
    await turnEnded(u);
    await calm(u);
    const stop = cl(u).find((e) => e.event === 'stop');
    const again = cl(u).find((e) => e.event === 'stop-again');
    check('IDX-739: IDX registered a Stop hook with the CLI and it ran at the end of the turn', cl(u).some((e) => e.event === 'hooks' && e.events.includes('Stop')) && stop?.hooks === 1, { stop, hooks: cl(u).filter((e) => e.event === 'hooks') });
    check('IDX-739: message read mid-run, no reply text after it: Stop was blocked once, quoting the message', stop?.blocked === true && /is the build green\?/.test(stop.reason ?? ''), stop);
    check('IDX-739: the agent answered, and the second Stop was not blocked (never twice in a turn)', again?.blocked === false && cl(u).filter((e) => e.event === 'stop').length === 1 && (await messages(u)).messages.some((m) => m.role === 'assistant' && /^Answering: .*is the build green\?/.test(textOf(m))), { again });
    check('IDX-739: one quiet note in the chat says IDX asked', (await notes(u)).length === 1, (await notes(u)).length);
    const mid = (await messages(u)).messages.find((m) => m.role === 'user' && textOf(m) === 'is the build green?');
    check('IDX-739: the mid-run message is stored as delivered (no longer queued)', mid?.delivered === true && !mid.queued, mid);
    // 9b. read mid-run, the agent replied after it: nothing is asked
    const r = await chat();
    await send(r, '!midreply:3000 step');
    await until('tool running', () => cl(r).some((e) => e.event === 'turn'));
    await send(r, 'is it green?');
    await turnEnded(r);
    await calm(r);
    check('IDX-739: reply text after the message: Stop passes, no ask, no note', cl(r).find((e) => e.event === 'stop')?.blocked === false && cl(r).every((e) => e.event !== 'stop-again') && (await notes(r)).length === 0, cl(r).filter((e) => e.event === 'stop'));
    check('IDX-739: that message is delivered too', (await messages(r)).messages.find((m) => m.role === 'user' && textOf(m) === 'is it green?')?.delivered === true);

    // 9c. the wait guard, in Bypass (hooks still run there)
    const w = await chat('claude', 'bypass');
    const waits = [
      ['sleep 600', true, /sleep 600 s/],
      ['until curl -sf localhost:9; do sleep 2; done', true, /no cap/],
      ['until ! pgrep -f build-all; do sleep 5; done', true, /pgrep/],
      ['end=$((SECONDS+60)); until curl -sf localhost:9 || [ $SECONDS -ge $end ]; do sleep 2; done', false, null],
      ['sleep 5', false, null],
    ];
    let n = 0;
    for (const [cmd] of waits) { await send(w, `!wait ${cmd}`); n += 1; await turnEnded(w, n); await calm(w); }
    const pre = cl(w).filter((e) => e.event === 'pretool');
    check('IDX-739 wait guard: the CLI asked the Bash hook for all five commands', pre.length === 5, pre.map((e) => e.command));
    for (const [i, [cmd, denied, why]] of waits.entries()) {
      check(`IDX-739 wait guard: ${denied ? 'held' : 'let through'}: ${cmd.slice(0, 60)}`, pre[i]?.denied === denied && (!why || why.test(pre[i].reason ?? '')) && (!denied || !String(pre[i].reason).includes('\n')), pre[i]);
    }
    check('IDX-739 wait guard: a held command is told the reason and a capped form to use', /IDX: .*(seq 1 20|SECONDS|kill -0)/.test(pre[0]?.reason ?? '') && /run_in_background/.test(pre[0]?.reason ?? ''), pre[0]?.reason);

    // 9d. the window: Delivered chip, Expected chip, long reply fold
    await host.call('approvals.focus', { windowId: first.id, focused: true, sessionId: u.id });
    await openChat(u.id);
    await until('delivered chip', () => M.eval(`document.querySelectorAll('[data-delivered]').length >= 1`), 8000);
    // IDX-955: IDX-839 (#762) turns the chip into "Answered" once the agent has replied after the message (here it did, after IDX's one ask).
    check('IDX-739 window: the mid-run message shows its chip; the agent replied after it, so it says "Answered"', await M.eval(`(() => { const c = [...document.querySelectorAll('[data-delivered]')]; return c.length > 0 && c.every((e) => e.textContent === (e.getAttribute('data-delivered') === 'answered' ? 'Answered' : 'Delivered')) && c.some((e) => e.textContent === 'Answered'); })()`));
    check('IDX-739 window: the quiet "asked the agent" note is in the transcript', await M.eval(`document.body.textContent.includes(${JSON.stringify(noteTitle)})`));
    await M.shot(join(OUT, 'idx739-delivered.png')).catch(() => null);

    const ex = await chat();
    await send(ex, '!expected:3000 go');
    await turnEnded(ex);
    await calm(ex);
    await openChat(ex.id);
    await until('expected chip', () => M.eval(`!!document.querySelector('[data-expected]')`), 8000);
    const chip = await M.eval(`document.querySelector('[data-expected]')?.textContent ?? null`);
    check('IDX-739 window: "Expected: …" is a chip on the Worked line', chip === 'expected about 1 minute' || /^expected about 1 minute/.test(chip ?? ''), chip);
    // The calmer screen folds what the agent said between steps into the turn's one line: open it first.
    await M.eval(`(() => { for (const b of document.querySelectorAll('[data-turn-fold="done"][aria-expanded="false"]')) b.click(); return 0; })()`);
    await until('turn lines open', () => M.eval(`!document.querySelector('[data-turn-fold="done"][aria-expanded="false"]')`), 8000);
    check('IDX-739 window: the reply no longer shows the line, but keeps the other words', await M.eval(`(() => { const t = [...document.querySelectorAll('[data-interim]')].map((e) => e.textContent).join(' '); return t.includes('Checking the build.') && !t.includes('Expected:'); })()`));
    check('IDX-739: the stored reply still holds the exact line (display only)', (await messages(ex)).messages.some((m) => m.role === 'assistant' && textOf(m).includes('Expected: about 1 minute.')));
    await M.shot(join(OUT, 'idx739-expected.png')).catch(() => null);

    const lr = await chat();
    await send(lr, '!longreply');
    await turnEnded(lr);
    await calm(lr);
    // IDX-955: IDX-940 (#757) shows answers in full unless over 400 lines; this 60-line reply folds only with "Show long answers in full" off (the old behaviour).
    await M.eval(`__idxTest.prefs.getState().update({ showLongAnswersInFull: false })`);
    await openChat(lr.id);
    await until('fold', () => M.eval(`!!document.querySelector('[data-long-reply]')`), 8000);
    // IDX-955: IDX-940 (#757) adds what the fold holds after the count ("· Evidence, Next steps"), so the label is matched by its start.
    check('IDX-739 window: a long reply shows its first block and folds the rest', await M.eval(`(() => { const f = document.querySelector('[data-long-reply]'); return f?.getAttribute('data-long-reply') === 'folded' && /^Show all · \\d+ more lines/.test(f.textContent ?? '') && document.body.textContent.includes('The build passes.') && !document.body.textContent.includes('fact number 30'); })()`));
    await M.eval(`document.querySelector('[data-long-reply] button').click()`);
    await until('fold open', () => M.eval(`document.body.textContent.includes('step number 22')`), 5000);
    check('IDX-739 window: opening the fold shows the whole rest; nothing was cut', await M.eval(`document.body.textContent.includes('fact number 30') && document.body.textContent.includes('step number 22')`));
    check('IDX-739: the stored reply is the whole text', (await messages(lr)).messages.some((m) => m.role === 'assistant' && textOf(m).includes('step number 22') && textOf(m).includes('The build passes.')));
    await M.shot(join(OUT, 'idx739-longreply.png')).catch(() => null);
  }

  } // SENDNOW_ONLY=1407 runs section 0 alone (a quick check while working on it)
  const shot = await M.shot(join(OUT, 'sendnow-window.png')).catch(() => null);
  log('screenshot (CDP only):', shot);
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  try { host?.close(); } catch { /* gone */ }
  try { await run?.close(); } catch { /* gone */ }
  await settled(run);
  const left = killLeftovers(DIR);
  if (left.length > 0) check('teardown: nothing of this run outlives it', false, left.map((r) => r.command.slice(0, 120)));
  writeFileSync(join(OUT, 'sendnow-results.json'), JSON.stringify(list, null, 2));
  rmSync(DIR, { recursive: true, force: true });
}
const failed = list.filter((c2) => !c2.ok);
log(`${list.length - failed.length}/${list.length} checks passed; results in ${OUT}`);
process.exit(failed.length === 0 ? 0 : 1);
