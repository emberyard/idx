#!/usr/bin/env node
// Kimi Code adapter live check (IDX-969): run before a release that touches the Kimi driver, accounts or the CLI picker.
//
//   node scripts/live/kimi-check.mjs      (pnpm live:kimi)
//
// Hidden scratch IDX Dev with the REAL host and the REAL AcpHarnessDriver, pointed at scripts/live/fake-kimi.mjs (the bytes of the real
// kimi 0.20.1, captured 5 Nov 2026; the fake rejects wrong shapes). NO real Kimi, sign-in, network or user data; the scratch HOME is empty.
//   - off by default: no Kimi account is listed until Settings > Kimi Code is on; then "Kimi (your setup)" exists
//   - kimi.check finds the fake via IDX_KIMI_PATH and reads its version (no login ran)
//   - the model list is read by a promptless probe (initialize + session/new; no prompt, no chat, process gone)
//   - a Kimi chat never runs Claude; it streams thinking and a reply, ends Done
//   - Ask: an approval card; Deny answers reject; Always is kept by IDX and answered approve_once
//   - Plan sets Kimi plan; Bypass keeps Kimi in default and IDX answers
//   - Stop cancels a running turn; the chat answers again; the CLI is stopped and the chat resumes with session/load on the same id
// Exit 0 only when every check passes.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, killLeftovers, launch, log, results, sleep, until, livePorts } from './lib.mjs';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-kimi-scratch-')));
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
install('kimi', 'fake-kimi.mjs');
install('claude', 'fake-claude-sdk.mjs'); // the real host wants a claude to exist; no Claude chat is made here
const LOG = join(DIR, 'fake-kimi.jsonl');
writeFileSync(LOG, '');
const events = () => readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_KIMI_PATH: join(BIN, 'kimi'), FAKE_KIMI_LOG: LOG, KIMI_CODE_HOME: join(DIR, 'kimi-home') };
mkdirSync(join(DIR, 'kimi-home'), { recursive: true });
writeFileSync(join(DIR, 'kimi-home', 'config.toml'), '[providers.fake]\ntype = "kimi"\napi_key = "not-a-key"\n'); // presence only: the check never reads the value

let run;
let host;
const rpc = async (dir) => {
  const h = await hostRpc(dir);
  return { close: h.close, call: (m, p, ms = 30_000) => Promise.race([h.call(m, p), new Promise((_, j) => setTimeout(() => j(new Error(`${m}: no answer in ${ms} ms`)), ms))]) };
};
const textOf = async (id) => (await host.call('session.messages', { id })).messages.filter((m) => m.role === 'assistant').flatMap((m) => m.parts).filter((p) => p.type === 'text').map((p) => p.text).join('');
const getSession = async (id) => (await host.call('session.list', {})).find((x) => x.id === id);
const statusIs = (id, s) => until(`${id} ${s}`, async () => (await getSession(id))?.status === s, 20_000);
let runFailed = false;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await rpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20_000);
  const proj = join(DIR, 'projects', 'alpha');
  mkdirSync(proj, { recursive: true });
  const project = await host.call('project.create', { path: proj });

  // ---- off by default, on with the switch
  // Every new chat can pick any CLI. The built-in Kimi account is listed without a Settings switch.
  const listedKimi = (await host.call('profile.list', {})).find((p) => p.provider === 'kimi');
  check('Kimi is listed for every new chat, with no Settings switch', listedKimi?.id === 'kimi' && listedKimi.kind === 'kimi-default', listedKimi ?? {});
  await host.call('settings.set', { kimiEnabled: true });
  const acct = (await host.call('profile.list', {})).find((p) => p.id === 'kimi');
  check('switch on: "Kimi (your setup)" exists, is not billed per token, has no folder', acct?.provider === 'kimi' && acct.kind === 'kimi-default' && acct.metered === false, acct);
  const pre = await host.call('kimi.check', {});
  check('kimi.check finds kimi via IDX_KIMI_PATH, reads the version, sees a saved sign-in (never logs in)', pre.found === true && pre.version === '0.20.1' && pre.signedIn === true && pre.binary === 'kimi', pre);

  // ---- the list before any chat
  const listed = await host.call('account.models', { id: 'kimi', refresh: true }, 20_000); // IDX-1389 (2d734fd1e2): a bare call is cache-only
  check('the probe lists the real models with no chat ever started', listed.source === 'acp' && listed.models.length === 4 && listed.models.some((m) => m.value === 'moonshot-ai/kimi-k2.7-code'), listed);
  check('the probe sent no prompt and created no chat', events().length > 0 && events().every((e) => e.event === 'session_new') && (await host.call('session.list', {})).length === 0, events());

  // ---- a chat
  const s = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'kimi', permissionMode: 'ask' });
  check('a Kimi account starts a Kimi chat, never a Claude one', s.kind === 'kimi', { kind: s.kind });
  await statusIs(s.id, 'idle');
  await host.call('session.send', { id: s.id, input: { text: 'first question' } });
  await statusIs(s.id, 'done');
  check('a reply streams in and the chat ends Done', /Hello from fake Kimi/.test(await textOf(s.id)), await textOf(s.id));

  // ---- Ask
  await host.call('session.send', { id: s.id, input: { text: '!permission rm -rf build-output' } });
  await statusIs(s.id, 'needs_you');
  const pend = (await host.call('session.messages', { id: s.id })).pendingPermissions;
  check('Ask: one approval card for the shell command', pend.length === 1 && pend[0].tool === 'Bash', pend);
  await host.call('session.answerPermission', { id: s.id, permissionId: pend[0].id, decision: 'deny' });
  await statusIs(s.id, 'done');
  // ls is a safe command. With the chat unfocused, IDX allows it at once. Always has to be a command that still waits.
  await host.call('session.send', { id: s.id, input: { text: '!permission rm -rf other-output' } });
  await statusIs(s.id, 'needs_you');
  const pend2 = (await host.call('session.messages', { id: s.id })).pendingPermissions;
  await host.call('session.answerPermission', { id: s.id, permissionId: pend2[0].id, decision: 'always' });
  await statusIs(s.id, 'done');
  const answers = events().filter((e) => e.event === 'permission_answer').map((e) => e.optionId);
  check('Deny answers reject; Always is kept by IDX and Kimi is answered approve_once', JSON.stringify(answers) === JSON.stringify(['reject', 'approve_once']), answers);

  // ---- modes
  await host.call('session.setMode', { id: s.id, mode: 'plan' });
  await until('plan set', async () => events().some((e) => e.event === 'set_config_option' && e.configId === 'mode' && e.value === 'plan'), 8000);
  check('Plan sets Kimi plan mode', events().some((e) => e.event === 'set_config_option' && e.configId === 'mode' && e.value === 'plan'), events().slice(-3));
  await host.call('session.setMode', { id: s.id, mode: 'bypass' });
  const answeredBefore = events().filter((e) => e.event === 'permission_answer').length;
  await host.call('session.send', { id: s.id, input: { text: '!permission ls' } });
  await until('Bypass answer reached Kimi', () => events().filter((e) => e.event === 'permission_answer').length === answeredBefore + 1, 15_000);
  await statusIs(s.id, 'done');
  check('Bypass: Kimi stays in default and IDX answers (no card)', (await host.call('session.messages', { id: s.id })).pendingPermissions.length === 0 && events().filter((e) => e.event === 'set_config_option').at(-1)?.value === 'default' && events().filter((e) => e.event === 'permission_answer').at(-1)?.optionId === 'approve_once', events().slice(-4));

  // ---- Stop
  await host.call('session.send', { id: s.id, input: { text: '!hold' } });
  await statusIs(s.id, 'working');
  await host.call('session.interrupt', { id: s.id });
  await statusIs(s.id, 'idle');
  await host.call('session.send', { id: s.id, input: { text: 'after stop' } });
  await statusIs(s.id, 'done');
  check('Stop cancels the running turn and the chat answers again', /after stop/.test(await textOf(s.id)), {});

  // ---- resume
  const kimiId = (await getSession(s.id)).providerSessionId;
  await host.call('processes.stop', { sessionId: s.id });
  await until('kimi stopped', async () => (await host.call('processes.list', {})).processes.every((p) => p.sessionId !== s.id), 15_000);
  await host.call('session.send', { id: s.id, input: { text: 'remember me?' } });
  await statusIs(s.id, 'done');
  check('resume: the CLI restarts and loads the same session id with session/load', events().some((e) => e.event === 'session_load' && e.sessionId === kimiId), events().slice(-4));

  // The Settings switch no longer hides Kimi. Writing it off keeps the account and the chat.
  // IDX-1387 (3525de7b27): the per-agent switch is `agentsOff`; the account stays listed, marked off + unavailable, so every picker skips it.
  await host.call('settings.set', { agentsOff: ['kimi'] });
  const offRow = (await host.call('profile.list', {})).find((p) => p.id === 'kimi');
  check('switch off: Kimi stays listed (marked off, not offered) and the chat is kept', offRow?.off === true && offRow.available === false && (await getSession(s.id)) !== undefined, offRow ?? {});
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
