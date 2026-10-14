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
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, killLeftovers, launch, log, results, sleep, until } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-approvals-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-approvals-scratch-')));
// IDX_LIVE_PORT_OFFSET: a second live run at the same time (another agent) shifts every debug port.
const PORT_OFFSET = Number(process.env.IDX_LIVE_PORT_OFFSET ?? 0);
const PORTS = { cdp: 9511 + PORT_OFFSET, inspector: 9512 + PORT_OFFSET };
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
  run = await launch(DIR, PORTS, { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: LOG, PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` });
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
  await host.call('settings.set', { approvalTimeoutSec: 5 });

  // 1. Full access
  const full = await chat('bypass', '!bash');
  await until('full access replies', () => replied(full), 20000);
  check('Full access: nothing asked, nothing judged', (await pending(full)) === 0 && (await approvals()).entries.length === 0 && !events().some((e) => e.event === 'asked'));

  // 2. nobody looking: SAFE answered at once
  const away = await chat('ask', '!bash');
  await until('away chat replies without anyone answering', () => replied(away), 20000);
  let a = await approvals();
  check('away: a SAFE request is allowed at once, no card waits', a.entries.some((e) => e.outcome === 'allowed-away' && e.level === 'safe') && (await pending(away)) === 0, a.entries[0]);

  // 3. chat in focus: waits, then the timeout allows it
  const focused = await chat('ask', 'hello');
  await until('focused chat idle', () => replied(focused), 20000);
  await host.call('approvals.focus', { windowId: 'w1', focused: true, sessionId: focused.id });
  await host.call('session.send', { id: focused.id, input: { text: '!bash' } });
  const t0 = Date.now();
  await until('card is waiting', async () => (await pending(focused)) === 1, 10000);
  check('focused: the request waits as a card (not auto-answered)', Date.now() - t0 < 4000);
  await until('timeout allows it', async () => (await pending(focused)) === 0, 15000);
  const waited = Date.now() - t0;
  a = await approvals();
  check('focused: the 5 s timeout allows a SAFE request (and only then)', waited >= 4000 && waited < 12000 && a.entries.some((e) => e.id && e.outcome === 'allowed-timeout'), { waited });

  // 4. SERIOUS held, other chat not blocked
  const serious = await chat('ask', '!sudo');
  await until('serious waits', async () => (await pending(serious)) === 1, 10000);
  const other = await chat('ask', '!bash'); // focus is on `focused`, so this chat is "away": answered at once
  await until('other chat is not blocked by the held request', () => replied(other), 20000);
  await sleep(7000); // past the 5 s timeout
  check('SERIOUS (sudo) is still pending after the timeout and another chat went on', (await pending(serious)) === 1);
  a = await approvals();
  const sud = a.entries.find((e) => e.ruleId === 'sudo');
  check('SERIOUS is logged as held with its rule and reason', sud?.outcome === 'held' && sud.level === 'serious' && /admin/.test(sud.reason), sud);
  await host.call('session.answerPermission', { id: serious.id, permissionId: (await host.call('session.messages', { id: serious.id })).pendingPermissions[0].id, decision: 'deny' });

  // 5. CAUTION
  const caution = await chat('ask', '!caution');
  await until('caution waits', async () => (await pending(caution)) === 1, 10000);
  await host.call('approvals.focus', { windowId: 'w1', focused: false, sessionId: null });
  await sleep(7000);
  check('CAUTION waits while the away rule is off, even with nobody focused', (await pending(caution)) === 1);
  await host.call('settings.set', { approvalCautionWhenAway: true });
  const caution2 = await chat('ask', '!caution');
  await until('caution2 asked', async () => (await pending(caution2)) === 1, 10000).catch(() => null);
  await until('caution allowed after timeout when away + rule on', async () => (await pending(caution2)) === 0, 20000).catch(() => null);
  check('CAUTION is allowed on timeout only with the rule on and nobody focused', (await pending(caution2)) === 0 && (await approvals()).entries.some((e) => e.ruleId === 'bash.script' && e.outcome === 'allowed-timeout'));

  // 6. always ask for this kind
  await host.call('approvals.alwaysAsk', { ruleId: 'read.safe', on: true });
  const forced = await chat('ask', '!bash');
  await until('forced chat asks', async () => (await pending(forced)) === 1, 10000);
  await sleep(7000);
  check('"Always ask for this kind": a SAFE kind is now held even when away', (await pending(forced)) === 1 && (await approvals()).entries.some((e) => e.id && e.outcome === 'held' && e.ruleId === 'read.safe'));
  const asked = events().filter((e) => e.event === 'asked');
  check('the fake CLI saw judge-allowed answers only for safe/timeout cases (no sudo allowed)', !asked.some((e) => e.command.startsWith('sudo') && e.behavior === 'allow'), asked.map((e) => `${e.command}:${e.behavior}`));
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  try { host?.close(); } catch { /* gone */ }
  try { await run?.close(); } catch { /* gone */ }
  await sleep(1000);
  const left = killLeftovers(DIR);
  if (left.length > 0) check('teardown: nothing of this run outlives it', false, left.map((r) => r.command.slice(0, 120)));
  writeFileSync(join(OUT, 'approvals-results.json'), JSON.stringify(list, null, 2));
  rmSync(DIR, { recursive: true, force: true });
}
const failed = list.filter((c) => !c.ok);
log(`${list.length - failed.length}/${list.length} checks passed; results in ${OUT}`);
process.exit(failed.length === 0 ? 0 : 1);
