#!/usr/bin/env node
// Smart approvals check (ticket 179): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/approvals-test.mjs [outDir]
//
// A hidden scratch IDX Dev (scratch data dir and HOME) with the REAL Claude driver on scripts/live/fake-claude-perm.mjs, which
// asks for a tool exactly when its permission mode would. Window focus is reported over RPC (`approvals.focus`) the way a
// renderer does. Never the user's data, CLIs, Keychain or screen.
//   1. Full access never asks and is not judged.   2. Nobody looking: a SAFE request is answered at once, no prompt waits.
//   3. Chat in focus: the card waits, then the timeout (5 s here) allows it.   4. SERIOUS (sudo) stays pending past the
//   timeout and does not block another chat.   5. CAUTION waits unless the away rule is on and nobody is focused.
//   6. Every decision is in approvals.log with rule and reason; "Always ask for this kind" turns a SAFE kind into a held one.
//   7. IDX-742 Answer for me: recommended option after the wait while away (note + Diagnostics); never free text, deploy words, held requests, Wait for me, or you at the keyboard.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BYPASS_HELD } from '../../packages/protocol/src/config.ts';
import { ROOT, hold, hostRpc, killLeftovers, launch, log, results, settled, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-approvals-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-approvals-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-perm.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const LOG = join(DIR, 'fake-claude.jsonl');
writeFileSync(LOG, '');
const events = () => readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

let run;
let host;
try {
  run = await launch(DIR, PORTS, { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: LOG, IDX_TEST_POWER_HOOK: '1', PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` });
  // IDX-1151: presence goes through desktop main's reporter (the test override), never straight to the host. Main sends its REAL sample
  // every 15 s; a `time.presence` call from here was overwritten by the next tick (real Mac: not locked), so the away answer waited for
  // another 15 s recheck and the 30 s wait ran out about one run in three. The override also pins idle time, so the person at the Mac
  // (active or away) cannot change what these checks see. Hidden windows are never key, so appFocused is false until a step says otherwise.
  await until('presence hook', () => run.main.eval('typeof globalThis.__idxPresence === "object"'), 10000);
  const presence = (o) => run.main.eval(`__idxPresence.override(${JSON.stringify(o)})`);
  await presence({ idleMs: 0, locked: false, asleep: false, appFocused: false });
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const path = join(DIR, 'projects', 'p');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  const chat = async (mode, prompt) => {
    const s = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: mode });
    await host.call('session.send', { id: s.id, input: { text: prompt } });
    return s;
  };
  const pending = async (s) => (await host.call('session.messages', { id: s.id })).pendingPermissions?.length ?? 0;
  const replied = async (s) => (await host.call('session.messages', { id: s.id })).messages.some((m) => m.role === 'assistant');
  const approvals = () => host.call('approvals.log', {});
  await host.call('settings.set', { approvalTimeoutSec: 0 });

  // 1. Full access
  const full = await chat('bypass', '!bash');
  await until('full access replies', () => replied(full), 20000);
  check('Bypass: nothing asked, nothing judged', (await pending(full)) === 0 && (await approvals()).entries.length === 0 && !events().some((e) => e.event === 'asked'));

  // 1b. IDX-739 Bypass held list through the REAL Claude driver: the SDK PreToolUse callback answers `ask` for a held call, the fake
  // CLI then calls can_use_tool (as the real CLI 2.1.295 did), and the card says why. Allowed ones run with no card.
  const pendingList = async (s) => (await host.call('session.messages', { id: s.id })).pendingPermissions ?? [];
  // IDX-955: IDX-916 made Bypass run risky kinds by default (one "Ran in Bypass" line, no card). Check that, then turn every kind to
  // "Hold and ask" (the setting the held-card path needs) so the held-card checks below stay covered.
  const dflt = await chat('bypass', '!cmd npm publish');
  await until('default Bypass: npm publish replies', () => replied(dflt), 20000);
  check('IDX-916 Claude Bypass by default: npm publish runs with no card', (await pending(dflt)) === 0);
  // IDX-1406 (owner, 25 Nov): by default Run without asking holds nothing, IDX's own data included (was always held, IDX-1334), and the
  // bedtime case (a brief written with a here-doc whose TEXT names the data folder and the database) never waits. The fake only reports.
  const night = [
    ["the here-doc brief that held a chat at bedtime", "mkdir -p /tmp/ov/H\ncat > /tmp/ov/H/BRIEF.md <<'EOF'\n- Never touch the data folders (`~/Library/Application Support/IDX*`), idx.db, host.json or secrets.key.\nEOF\necho written"],
    ['a read-only sqlite3 query of the database', 'sqlite3 -readonly "$HOME/Library/Application Support/IDX/idx.db" "select count(*) from sessions"'],
  ];
  for (const [label, cmd] of night) {
    const s = await chat('bypass', `!cmd ${cmd}`);
    await until(`default Bypass: ${label} replies`, () => replied(s), 20000);
    const asked = events().some((e) => e.event === 'hook' && e.command === cmd && e.decision === 'ask');
    check(`IDX-1406 Claude Run without asking by default: ${label} runs with no card`, (await pending(s)) === 0 && !asked);
  }
  await host.call('settings.set', { approvalBypassHeld: ['publish', 'secret', 'spend', 'force-push', 'delete-outside', 'remote-delete', 'system', 'guardrail', 'write-outside', 'pipe-to-shell'] });
  const okRun = await chat('bypass', '!cmd npm publish --dry-run');
  await until('dry-run replies', () => replied(okRun), 20000);
  check('IDX-739 Claude Bypass: npm publish --dry-run runs with no card', (await pending(okRun)) === 0 && !events().some((e) => e.event === 'hook' && e.command === 'npm publish --dry-run'));
  const pub = await chat('bypass', '!cmd npm publish');
  await until('npm publish held as a card', async () => (await pending(pub)) === 1, 15000);
  const card = (await pendingList(pub))[0];
  const hookEv = events().find((e) => e.event === 'hook' && e.command === 'npm publish');
  check('IDX-739 Claude Bypass: npm publish is held: the callback said ask (mode bypassPermissions) and the card carries "held"', hookEv?.decision === 'ask' && hookEv?.mode === 'bypassPermissions' && (hookEv?.reason ?? '').startsWith(BYPASS_HELD.copy.heldLine('').trimEnd()) && card?.held?.key === 'publish:npm publish', { hookEv, held: card?.held });
  check('IDX-739 Claude Bypass: the held card is still waiting after the timeout', await hold('held card stays', async () => (await pending(pub)) === 1, 6000));
  await host.call('session.answerPermission', { id: pub.id, permissionId: card.id, decision: 'deny' });
  for (const [cmd, label] of [['git push --force-with-lease origin main', 'force-push to main'], ['rm -rf /usr/local/idx-live-never-there', 'delete outside the project (the scratch project and HOME live in a temp folder, so the target is outside both)'], ['gh release create v9', 'gh release create']]) {
    const s = await chat('bypass', `!cmd ${cmd}`);
    await until(`${label} held`, async () => (await pending(s)) === 1, 15000).catch(() => null);
    const p = (await pendingList(s))[0];
    check(`IDX-739 Claude Bypass: ${label} is held with a reason`, !!p?.held?.reason, p?.held);
    if (p) await host.call('session.answerPermission', { id: s.id, permissionId: p.id, decision: 'deny' });
  }
  // IDX-741: a delete IDX cannot resolve, and running a file curl just wrote, are held too.
  for (const [cmd, label, want] of [['rm -rf $IDX_UNSET_DIR/', 'delete of a path IDX cannot resolve', /can.t resolve/], ['curl -o i.sh http://127.0.0.1:9/i && bash i.sh', 'download then run', /just downloaded/]]) {
    const s = await chat('bypass', `!cmd ${cmd}`);
    await until(`${label} held`, async () => (await pending(s)) === 1, 15000).catch(() => null);
    const p = (await pendingList(s))[0];
    check(`IDX-741 Claude Bypass: ${label} is held with its reason`, want.test(p?.held?.reason ?? ''), p?.held);
    if (p) await host.call('session.answerPermission', { id: s.id, permissionId: p.id, decision: 'deny' });
  }
  const viewOk = await chat('bypass', '!cmd gh release view v1');
  await until('gh release view replies', () => replied(viewOk), 20000);
  check('IDX-739 Claude Bypass: gh release view runs with no card', (await pending(viewOk)) === 0);
  // Learning: 3 Allows of vercel deploy in this project -> one offer row; Yes -> the 4th runs with no card.
  const deploy = await chat('bypass', 'hello');
  await until('deploy chat idle', () => replied(deploy), 20000);
  for (let n = 1; n <= 3; n++) {
    await host.call('session.send', { id: deploy.id, input: { text: '!cmd vercel deploy --prod' } });
    await until(`deploy ${n} held`, async () => (await pending(deploy)) === 1, 15000);
    await host.call('session.answerPermission', { id: deploy.id, permissionId: (await pendingList(deploy))[0].id, decision: 'allow' });
    await until(`deploy ${n} answered`, async () => (await pending(deploy)) === 0, 10000);
  }
  const offerMsg = () => host.call('session.messages', { id: deploy.id }).then((v) => v.messages.find((m) => m.parts.some((p) => p.type === 'notice' && p.bypassOffer)));
  await until('the offer row is in the chat', async () => !!(await offerMsg()), 10000).catch(() => null);
  const om = await offerMsg();
  check('IDX-739 learning: after 3 Allows one offer row "Stop asking for … in this project?"', om?.parts?.[0]?.bypassOffer?.key === 'publish:vercel deploy' && /^Stop asking for/.test(om?.parts?.[0]?.title ?? ''), om?.parts?.[0]);
  if (om) check('IDX-739 learning: Yes is accepted', (await host.call('approvals.bypassOffer', { sessionId: deploy.id, messageId: om.id, accept: true })).ok === true);
  await host.call('session.send', { id: deploy.id, input: { text: '!cmd vercel deploy --prod' } });
  // pending is already 0 the moment send returns, before the CLI asks. Wait for the learned allow in the log (no card left).
  const learnedRun = await until('4th deploy runs with no card', async () => {
    const waiting = await pending(deploy);
    const hit = (await approvals()).entries.some((e) => e.sessionId === deploy.id && e.outcome === 'allowed-bypass' && /stop asking/.test(e.reason));
    return hit && waiting === 0 ? true : null;
  }, 20000).then(() => true, async () => false);
  check('IDX-739 learning: the 4th vercel deploy in this project runs with no card', learnedRun, { pending: await pending(deploy), reasons: (await approvals()).entries.filter((e) => e.sessionId === deploy.id).map((e) => `${e.outcome}:${e.reason}`) });
  const settingsNow = await host.call('settings.get', {});
  check('IDX-739 learning: stored per project in host settings', (settingsNow.approvalBypassAllowed?.[project.id] ?? []).includes('publish:vercel deploy'), settingsNow.approvalBypassAllowed);
  await host.call('settings.set', { approvalBypassAllowed: {} });

  // 2. Never (unset): a low-risk request waits in every focus state. Nothing is answered without a press.
  const decisionLine = async (s) => (await host.call('session.messages', { id: s.id })).messages.flatMap((m) => m.parts ?? []).map((p) => p.title ?? '').filter(Boolean);
  const away = await chat('ask', '!bash');
  await until('away chat asked', async () => (await pending(away)) === 1, 20000);
  let a = await approvals();
  check('away, Never: a SAFE request waits, and nothing is allowed without a press', await hold('away stays pending', async () => (await pending(away)) === 1, 7000) && !a.entries.some((e) => e.sessionId === away.id && (e.outcome === 'allowed-away' || e.outcome === 'allowed-timeout')) && !(await decisionLine(away)).some((t) => /Allowed by/.test(t)), a.entries.filter((e) => e.sessionId === away.id));
  const focusedNever = await chat('ask', 'hello');
  await until('focused-never chat idle', () => replied(focusedNever), 20000);
  await host.call('approvals.focus', { windowId: 'w1', focused: true, sessionId: focusedNever.id });
  await host.call('session.send', { id: focusedNever.id, input: { text: '!bash' } });
  await until('focused Never card', async () => (await pending(focusedNever)) === 1, 10000);
  check('focused, Never: a SAFE request waits, and nothing is allowed without a press', await hold('focused never stays', async () => (await pending(focusedNever)) === 1, 7000) && !(await approvals()).entries.some((e) => e.sessionId === focusedNever.id && (e.outcome === 'allowed-away' || e.outcome === 'allowed-timeout')));

  // 3. Trust > If I don't answer = 5 s: the same wait whether or not the chat is in front, then that rule answers and writes the line.
  await host.call('settings.set', { approvalTimeoutSec: 5 });
  const ruleLine = /Allowed by your Trust setting “If I don’t answer” \(5 s\)/;
  const awayTimed = await chat('ask', '!bash');
  const tAway = Date.now();
  await until('away timeout card', async () => (await pending(awayTimed)) === 1, 10000);
  check('away, 5 s: the request is not answered before the time', Date.now() - tAway < 4000 && (await pending(awayTimed)) === 1);
  await until('away timeout allows it', async () => (await pending(awayTimed)) === 0, 15000);
  const awayWaited = Date.now() - tAway;
  a = await approvals();
  check('away, 5 s: allowed only after the time, by the If I don\'t answer rule, with the decision line', awayWaited >= 4000 && awayWaited < 12000 && a.entries.some((e) => e.sessionId === awayTimed.id && e.outcome === 'allowed-timeout' && e.level === 'safe') && !a.entries.some((e) => e.outcome === 'allowed-away') && (await decisionLine(awayTimed)).some((t) => ruleLine.test(t)), { awayWaited, lines: await decisionLine(awayTimed) });

  const focused = await chat('ask', 'hello');
  await until('focused chat idle', () => replied(focused), 20000);
  await host.call('approvals.focus', { windowId: 'w1', focused: true, sessionId: focused.id });
  await host.call('session.send', { id: focused.id, input: { text: '!bash' } });
  const t0 = Date.now();
  await until('card is waiting', async () => (await pending(focused)) === 1, 10000);
  check('focused: the request waits as a card (not auto-answered)', Date.now() - t0 < 4000 && (await pending(focused)) === 1);
  await until('timeout allows it', async () => (await pending(focused)) === 0, 15000);
  const waited = Date.now() - t0;
  a = await approvals();
  check('focused: the 5 s timeout allows a SAFE request (and only then), and the decision line names the rule', waited >= 4000 && waited < 12000 && a.entries.some((e) => e.sessionId === focused.id && e.outcome === 'allowed-timeout') && (await decisionLine(focused)).some((t) => ruleLine.test(t)), { waited, lines: await decisionLine(focused) });

  // 4. SERIOUS held, other chat not blocked
  const serious = await chat('ask', '!sudo');
  await until('serious waits', async () => (await pending(serious)) === 1, 10000);
  const other = await chat('ask', '!bash'); // focus is on `focused`, so this chat is "away": answered at once
  await until('other chat is not blocked by the held request', () => replied(other), 20000);
  check('SERIOUS (sudo) is still pending after the timeout and another chat went on', await hold('sudo stays pending', async () => (await pending(serious)) === 1, 7000));
  a = await approvals();
  const sud = a.entries.find((e) => e.ruleId === 'sudo');
  check('SERIOUS is logged as held with its rule and reason', sud?.outcome === 'held' && sud.level === 'serious' && /admin/.test(sud.reason), sud);
  await host.call('session.answerPermission', { id: serious.id, permissionId: (await host.call('session.messages', { id: serious.id })).pendingPermissions[0].id, decision: 'deny' });

  // 5. CAUTION
  const caution = await chat('ask', '!caution');
  await until('caution waits', async () => (await pending(caution)) === 1, 10000);
  await host.call('approvals.focus', { windowId: 'w1', focused: false, sessionId: null });
  check('CAUTION waits while the away rule is off, even with nobody focused', await hold('caution stays', async () => (await pending(caution)) === 1, 7000));
  await host.call('settings.set', { approvalCautionWhenAway: true });
  const caution2 = await chat('ask', '!caution');
  await until('caution2 asked', async () => (await pending(caution2)) === 1, 10000).catch(() => null);
  await until('caution allowed after timeout when away + rule on', async () => (await pending(caution2)) === 0, 20000).catch(() => null);
  check('CAUTION is allowed on timeout only with the rule on and nobody focused', (await pending(caution2)) === 0 && (await approvals()).entries.some((e) => e.ruleId === 'bash.script' && e.outcome === 'allowed-timeout'));

  // 6. always ask for this kind
  await host.call('approvals.alwaysAsk', { ruleId: 'read.safe', on: true });
  const forced = await chat('ask', '!bash');
  await until('forced chat asks', async () => (await pending(forced)) === 1, 10000);
  check('"Always ask for this kind": a SAFE kind is now held even when away', await hold('forced kind stays', async () => (await pending(forced)) === 1, 7000) && (await approvals()).entries.some((e) => e.id && e.outcome === 'held' && e.ruleId === 'read.safe'));
  // 7. IDX-742 Answer for me when away: a non-critical question is answered with its FIRST option (security review 22 Nov, finding 24:
  // an option the agent labelled Recommended is never preferred) once the wait passes while
  // you are away; free text, money / deploy words and held Bypass requests keep waiting; the Labs switch Off and a window in front stop it.
  await host.call('approvals.focus', { windowId: 'w1', focused: false, sessionId: null });
  const answeredEv = (text) => events().find((e) => e.event === 'asked' && e.tool === 'AskUserQuestion' && e.command === text);
  const offChat = await chat('bypass', '!ask');
  await until('answer-off question waits', async () => (await pending(offChat)) === 1, 15000);
  check('IDX-786: with Answer for me at Wait for me, a question keeps waiting even when away', await hold('question stays', async () => (await pending(offChat)) === 1, 6000) && !(await approvals()).entries.some((e) => e.outcome === 'away-chose'));
  await host.call('settings.set', { approvalAwayMinutes: 0.05 }); // 3 s
  const focusChat = await chat('bypass', 'hello');
  await until('focus chat idle', () => replied(focusChat), 20000);
  await host.call('approvals.focus', { windowId: 'w1', focused: true, sessionId: focusChat.id });
  await host.call('settings.set', { approvalAwayMinutes: 0.05 });
  await presence({ idleMs: 0, locked: false, asleep: false, appFocused: true });
  await host.call('session.send', { id: focusChat.id, input: { text: '!ask' } });
  await until('in-focus question waits', async () => (await pending(focusChat)) === 1, 15000);
  check('IDX-742: with a window in front and you active, the question keeps waiting past the time', await hold('in-focus question stays', async () => (await pending(focusChat)) === 1, 7000));
  await presence({ idleMs: 0, locked: true, asleep: false, appFocused: true }); // screen locked = away
  await until('locked: answered with the first option', async () => (await pending(focusChat)) === 0, 30000);
  const got = events().filter((e) => e.event === 'asked' && e.tool === 'AskUserQuestion' && e.command === '!ask').at(-1);
  check('IDX-742: away (locked) -> IDX answered the first option, not the one the agent labelled Recommended (finding 24)', got?.behavior === 'allow' && got?.answers?.['Which test runner?'] === 'jest', got);
  const noteMsg = (await host.call('session.messages', { id: focusChat.id })).messages.find((m) => m.parts.some((x) => x.type === 'notice' && x.awayChoice));
  check('IDX-742: a visible note says what IDX chose and why (with Change)', /^IDX chose "jest" because you were away/.test(noteMsg?.parts?.[0]?.title ?? '') && noteMsg?.parts?.[0]?.awayChoice?.chose === 'jest', noteMsg?.parts?.[0]);
  check('IDX-742: it is recorded in Diagnostics (approvals.log: away-chose)', (await approvals()).entries.some((e) => e.outcome === 'away-chose' && e.sessionId === focusChat.id && e.summary === 'jest'));
  check('IDX-742: the question that arrived while the switch was Off is not answered behind your back after it is turned On', (await pending(offChat)) === 1);
  for (const [text, label] of [['!askfree', 'a free-text question (no options)'], ['!askrisk', 'a question about deploying to production']]) {
    const c = await chat('bypass', text);
    await until(`${label} waits`, async () => (await pending(c)) === 1, 15000);
    check(`IDX-742: ${label} keeps waiting while away`, await hold(`${label} stays`, async () => (await pending(c)) === 1, 7000) && !(await approvals()).entries.some((e) => e.sessionId === c.id && e.outcome === 'away-chose'));
  }
  const heldChat = await chat('bypass', '!cmd npm publish');
  await until('held request waits', async () => (await pending(heldChat)) === 1, 15000);
  check('IDX-742: a held Bypass request (npm publish) still waits while away', await hold('held publish stays', async () => (await pending(heldChat)) === 1, 7000) && !(await approvals()).entries.some((e) => e.sessionId === heldChat.id && e.outcome === 'away-chose'));
  // IDX-1546: every question leaves one record row, whatever he did with it. Away answering is off and he is at the Mac.
  await host.call('settings.set', { approvalAwayMinutes: 0 });
  await presence({ idleMs: 0, locked: false, asleep: false, appFocused: true });
  const record = async (s, permId) => (await host.call('session.messages', { id: s.id })).messages.filter((m) => m.id === `decision:${permId}`).flatMap((m) => m.parts);
  const waiting = async (s) => (await host.call('session.messages', { id: s.id })).pendingPermissions?.[0];
  const recChat = await chat('ask', '!ask');
  await until('record: question waits', async () => (await pending(recChat)) === 1, 15000);
  const q1 = await waiting(recChat);
  await host.call('session.answerPermission', { id: recChat.id, permissionId: q1.id, decision: 'allow', answers: { 'Which test runner?': 'vitest (Recommended)' } });
  const r1 = (await record(recChat, q1.id))[0];
  check('IDX-1546: answered: one record "You answered: <option>", options with the chosen one marked, no internal tool name',
    r1?.title === 'You answered: vitest (Recommended)' && r1.decision?.questions?.[0]?.options?.find((o) => o.label === 'vitest (Recommended)')?.chosen === true && !JSON.stringify(r1).includes('AskUserQuestion'), r1);
  const sk = await chat('ask', '!ask');
  await until('record: second question waits', async () => (await pending(sk)) === 1, 15000);
  const q2 = await waiting(sk);
  await host.call('session.answerPermission', { id: sk.id, permissionId: q2.id, decision: 'deny', message: "The user doesn't want to proceed with this tool use. The tool use was rejected (nothing ran or changed). To tell you how to proceed, the user said:\nJust pick the simplest" });
  const r2 = (await record(sk, q2.id))[0];
  check('IDX-1546: skipped with a note: "You skipped this question", the offered options and his words kept', r2?.title === 'You skipped this question' && r2.decision?.note === 'Just pick the simplest' && r2.decision?.questions?.[0]?.options?.length === 2, r2);
  const ot = await chat('ask', '!ask');
  await until('record: third question waits', async () => (await pending(ot)) === 1, 15000);
  const q3 = await waiting(ot);
  await host.call('session.answerPermission', { id: ot.id, permissionId: q3.id, decision: 'allow', answers: { 'Which test runner?': 'node:test' } });
  const r3 = (await record(ot, q3.id))[0];
  check('IDX-1546: Other with text: the typed words are the answer', r3?.title === 'You answered: node:test' && r3.decision?.questions?.[0]?.other === 'node:test', r3);
  const reloaded = (await host.call('session.messages', { id: recChat.id })).messages.find((m) => m.id === `decision:${q1.id}`);
  check('IDX-1546: the record is a stored row (a reload still has it)', reloaded?.parts?.[0]?.decision?.kind === 'question');
  check('IDX-1546: away answer is the same row, with the chosen option marked', noteMsg?.parts?.[0]?.decision?.outcome === 'away' && noteMsg.parts[0].decision.questions?.[0]?.options?.find((o) => o.label === 'jest')?.chosen === true, noteMsg?.parts?.[0]);
  const asked = events().filter((e) => e.event === 'asked');
  check('the fake CLI saw judge-allowed answers only for safe/timeout cases (no sudo allowed)', !asked.some((e) => e.command.startsWith('sudo') && e.behavior === 'allow'), asked.map((e) => `${e.command}:${e.behavior}`));
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  try { host?.close(); } catch { /* gone */ }
  try { await run?.close(); } catch { /* gone */ }
  await settled(run);
  const left = killLeftovers(DIR);
  if (left.length > 0) check('teardown: nothing of this run outlives it', false, left.map((r) => r.command.slice(0, 120)));
  writeFileSync(join(OUT, 'approvals-results.json'), JSON.stringify(list, null, 2));
  rmSync(DIR, { recursive: true, force: true });
}
const failed = list.filter((c) => !c.ok);
log(`${list.length - failed.length}/${list.length} checks passed; results in ${OUT}`);
process.exit(failed.length === 0 ? 0 : 1);
