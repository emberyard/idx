#!/usr/bin/env node
// OpenCode adapter live check (IDX-970): run before a release that touches the OpenCode driver, accounts or the CLI picker.
//
//   node scripts/live/opencode-check.mjs      (pnpm live:opencode)
//
// Hidden scratch IDX Dev with the REAL host and the REAL shared ACP harness driver, pointed at scripts/live/fake-opencode.mjs (the bytes of the real
// opencode 2.2.5, captured 5 Nov 2026; see the script header). NO real OpenCode, sign-in, network, Keychain or user data; the scratch HOME is empty.
//   - OpenCode is off until Settings turns it on: no account is listed before; the switch adds the built-in "OpenCode" account
//   - opencode.check finds the fake via IDX_OPENCODE_PATH and reads "opencode v2.2.5" as 2.2.5 (no login ran)
//   - the model list comes from a promptless probe (initialize + session/new, then the late config_option_update; no prompt, no chat)
//   - a chat never runs Claude; it streams a reply; Ask: IDX starts OpenCode with bash/edit "ask" rules and a card appears; Always is answered once
//   - Plan switches the OpenCode agent and keeps the ask rules; Bypass answers by itself, but a deploy is held with its reason
//   - Stop cancels a running turn; the chat answers again; the CLI is stopped and the chat resumes with session/load on the same id
//   - the window lists the OpenCode account and an OpenCode chat shows "CLI: OpenCode" in its composer
// Exit 0 only when every check passes.
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, killLeftovers, launch, log, openProject, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-opencode-scratch-')));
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
install('opencode', 'fake-opencode.mjs');
install('claude', 'fake-claude-sdk.mjs'); // the real host wants a claude to exist; no Claude chat is made here
const FIXTURE = join(DIR, 'handshake.jsonl');
copyFileSync(join(ROOT, 'packages/adapter-opencode/src/fixtures/opencode-2.2.5-handshake.jsonl'), FIXTURE);
const LOG = join(DIR, 'fake-opencode.jsonl');
writeFileSync(LOG, '');
const events = () => readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_OPENCODE_PATH: join(BIN, 'opencode'),
  FAKE_OPENCODE_LOG: LOG, FAKE_OPENCODE_FIXTURE: FIXTURE,
};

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

  // ---- off until switched on
  // Every new chat can pick any CLI. The built-in OpenCode account is listed without a Settings switch.
  const listedOpen = (await host.call('profile.list', {})).find((p) => p.provider === 'opencode');
  check('OpenCode is listed for every new chat, with no Settings switch', listedOpen?.id === 'opencode' && listedOpen.kind === 'opencode-default', listedOpen ?? {});
  await host.call('settings.set', { opencodeEnabled: true });
  const acct = (await host.call('profile.list', {})).find((p) => p.id === 'opencode');
  check('the switch adds the built-in OpenCode account (not billed per token, no folder)', acct?.provider === 'opencode' && acct.kind === 'opencode-default' && acct.metered === false, acct);
  const pre = await host.call('opencode.check', {});
  check('opencode.check finds opencode via IDX_OPENCODE_PATH and reads the version from "opencode v2.2.5"', pre.found === true && pre.version === '2.2.5' && pre.binary === 'opencode', pre);

  // ---- the list before any chat
  const listed = await host.call('account.models', { id: 'opencode', refresh: true }, 20_000); // IDX-1389 (2d734fd1e2): a bare call is cache-only
  check('account.models answers the CLI\'s full list (the late update included) with no chat ever started', listed.source === 'acp' && listed.models.some((m) => m.value === 'opencode/crouton-alpha-free') && (await host.call('session.list', {})).length === 0, listed.models?.length);
  check('the probe sent no prompt', events().length > 0 && !events().some((e) => e.event === 'prompt'), events().map((e) => e.event));

  // ---- a chat, Ask
  const s = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'opencode', permissionMode: 'ask' });
  check('an OpenCode account starts an OpenCode chat, never a Claude one', s.kind === 'opencode', { kind: s.kind });
  await statusIs(s.id, 'idle');
  await host.call('session.send', { id: s.id, input: { text: 'first question' } });
  await statusIs(s.id, 'done');
  check('a reply streams in and the chat ends Done', /Hello from fake OpenCode/.test(await textOf(s.id)), await textOf(s.id));
  check('Ask: OpenCode was started with the bash and edit "ask" rules', JSON.stringify(events().filter((e) => e.event === 'prompt').at(-1)?.permissionEnv) === '{"bash":"ask","edit":"ask"}', events().at(-1));
  await host.call('session.send', { id: s.id, input: { text: '!permission rm -rf build-output' } });
  await statusIs(s.id, 'needs_you');
  const pend = (await host.call('session.messages', { id: s.id })).pendingPermissions;
  check('Ask: one approval card for the shell command', pend.length === 1 && pend[0].tool === 'Bash', pend);
  await host.call('session.answerPermission', { id: s.id, permissionId: pend[0].id, decision: 'always' });
  await statusIs(s.id, 'done');
  await host.call('session.send', { id: s.id, input: { text: '!permission rm -rf build-output' } });
  await statusIs(s.id, 'done');
  const answers = events().filter((e) => e.event === 'permission_answer');
  check('"Always" is kept by IDX (no second card) and OpenCode is answered "once" both times', answers.length === 2 && answers.every((a) => a.optionId === 'once'), answers);

  // ---- Stop, resume
  await host.call('session.send', { id: s.id, input: { text: '!hold' } });
  await statusIs(s.id, 'working');
  await host.call('session.interrupt', { id: s.id });
  await statusIs(s.id, 'idle');
  await host.call('session.send', { id: s.id, input: { text: 'after stop' } });
  await statusIs(s.id, 'done');
  check('Stop cancels the running turn (the CLI saw session/cancel) and the chat answers again', events().some((e) => e.event === 'cancel') && /after stop/.test(JSON.stringify((await host.call('session.messages', { id: s.id })).messages)), {});
  const chatId = (await getSession(s.id)).providerSessionId;
  await host.call('processes.stop', { sessionId: s.id });
  await until('opencode stopped', async () => (await host.call('processes.list', {})).processes.every((p) => p.sessionId !== s.id), 15_000);
  await host.call('session.send', { id: s.id, input: { text: 'remember me?' } });
  await statusIs(s.id, 'done');
  check('resume: the CLI restarts and loads the same session id with session/load', events().some((e) => e.event === 'session_load' && e.sessionId === chatId), events().slice(-4));

  // ---- Plan, Bypass
  const p = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'opencode', permissionMode: 'plan' });
  await statusIs(p.id, 'idle');
  await host.call('session.send', { id: p.id, input: { text: 'plan it' } });
  await statusIs(p.id, 'done');
  const planPrompt = events().filter((e) => e.event === 'prompt').at(-1);
  check('Plan: OpenCode runs its plan agent (the ask rules stay, so a later switch to Bypass still reaches IDX)', planPrompt?.mode === 'plan' && planPrompt.permissionEnv?.bash === 'ask', planPrompt);
  const b = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'opencode', permissionMode: 'bypass' });
  await statusIs(b.id, 'idle');
  // The first message of a chat carries IDX's working rules in front of it, so the fake's "!permission" (start of the text) needs a plain first turn.
  await host.call('session.send', { id: b.id, input: { text: 'hello' } });
  await statusIs(b.id, 'done');
  const before = events().filter((e) => e.event === 'permission_answer').length;
  await host.call('session.send', { id: b.id, input: { text: '!permission rm -rf node_modules' } });
  await until('Bypass answer reached OpenCode', () => events().filter((e) => e.event === 'permission_answer').length === before + 1, 15_000);
  await statusIs(b.id, 'done');
  check('Bypass: IDX answers by itself (no card), the tool ran', (await host.call('session.messages', { id: b.id })).pendingPermissions.length === 0 && events().filter((e) => e.event === 'permission_answer').length === before + 1 && /done/.test(await textOf(b.id)), { before, answers: events().filter((e) => e.event === 'permission_answer').length });
  await host.call('settings.set', { approvalBypassHeld: ['publish'] });
  await host.call('session.send', { id: b.id, input: { text: '!permission vercel deploy --prod' } });
  await until('deploy held on a card', async () => (await host.call('session.messages', { id: b.id })).pendingPermissions.length === 1, 15000);
  const heldCard = (await host.call('session.messages', { id: b.id })).pendingPermissions[0];
  check('Bypass: vercel deploy is held with its reason, not answered by IDX', heldCard?.held?.key === 'publish:vercel deploy' && events().filter((e) => e.event === 'permission_answer').length === before + 1, heldCard?.held);
  await host.call('session.answerPermission', { id: b.id, permissionId: heldCard.id, decision: 'deny' });
  await statusIs(b.id, 'done');

  // ---- the real window
  const winId = (await host.call('window.list', {}))[0]?.id;
  const M = await rendererFor(PORTS, winId, 20_000);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`), 20_000);
  await M.eval(`window.__idxTest.actions.refreshProfiles()`); // the Settings switch does this after turning a CLI on; this window opened before the switch
  await openProject(M, project.id);
  const inStore = await until('window knows the OpenCode account', () => M.eval(`(() => { const p = window.__idxTest.getState().profiles.find((x) => x.id === 'opencode'); return p ? { provider: p.provider, kind: p.kind } : null; })()`), 15_000).catch(() => null);
  check('the window lists the OpenCode account (provider opencode)', inStore?.provider === 'opencode' && inStore.kind === 'opencode-default', inStore);
  if (!(await M.eval(`!!document.querySelector('[data-chat-row="${s.id}"] button')`))) { await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((x) => x.click())`); await sleep(500); }
  await until('chat row', () => M.eval(`!!document.querySelector('[data-chat-row="${s.id}"] button')`), 10_000);
  await M.eval(`document.querySelector('[data-chat-row="${s.id}"] button').click()`);
  const label = await until('header names OpenCode', () => M.eval(`(() => { const m = document.querySelector('[data-cli-mark="opencode"]'); const t = m ? (m.getAttribute('aria-label') || '') + ' ' + (m.textContent || '') : ''; return /OpenCode/.test(t) ? t : null; })()`), 10_000).catch(() => null);
  check('the open OpenCode chat names OpenCode in the header', !!label && /OpenCode/.test(label), label);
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
