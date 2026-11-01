#!/usr/bin/env node
// Gemini ACP depth check (IDX-238): live, hidden scratch IDX Dev, host RPC only, REAL Gemini driver on the FAKE gemini
// (scripts/live/fake-gemini-acp.mjs: it asks the client for terminal/*, REJECTS a wrong answer shape, sends usage_update and a
// reply after the turn). Never a real CLI, login or spend; nothing on the real screen.
//   pnpm build && scripts/live/live-lock.sh geminiterm pnpm live:geminiterm [outDir]
// Proves: Labs ▸ Gemini runs commands through IDX Off = the CLI is told it cannot (`terminal: false`) and nothing runs;
// On = a command runs through IDX and its output is the tool result; a command left running is a background task row
// (running, then completed with its last line), the CLI's later reply is stored, the context reading follows usage_update;
// the switch turned Off mid-chat refuses the next command out loud; the fake logged no `bad_answer`.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, killLeftovers, launch, livePorts, log, results, until } from './lib.mjs';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-geminiterm-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'gemini'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-gemini-acp.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'gemini'), 0o755);
const LOG = join(DIR, 'gemini.jsonl');
writeFileSync(LOG, '');
const events = () => readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const ENV = { IDX_FAKE_DRIVER: '0', IDX_GEMINI_PATH: join(BIN, 'gemini'), GEMINI_API_KEY: 'fake-key-never-sent', FAKE_GEMINI_LOG: LOG, FAKE_CLI_MB: '10', PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };
const LAB = 'chats.gemini-terminal';

let run;
let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const path = join(DIR, 'projects', 'term');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  const profile = (await host.call('profile.list', {})).find((p) => p.provider === 'gemini' && !String(p.kind ?? '').startsWith('antigravity'))?.id;
  check('a Gemini account exists', !!profile);
  const parts = async (id) => ((await host.call('session.messages', { id })).messages ?? []).flatMap((m) => m.parts.map((p) => ({ ...p, _role: m.role })));
  const chat = async (text) => {
    const s = await host.call('session.create', { projectId: project.id, kind: 'gemini', profileId: profile, permissionMode: 'ask' });
    await host.call('session.send', { id: s.id, input: { text } });
    return s;
  };
  const statusOf = async (s) => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === s.id)?.status;
  const reply = async (s, needle) => until(`reply has ${needle}`, async () => (await parts(s.id)).some((p) => p.type === 'text' && p._role === 'assistant' && p.text.includes(needle)), 30000);
  const lab = (state) => host.call('labs.set', { id: LAB, state });

  // 1. Explicit Off (this switch stays Off): told it cannot, nothing runs.
  await lab('off');
  const off = await chat('!term echo hi');
  await reply(off, 'no terminal capability');
  check('Off: the CLI was told terminal:false and asked for no command', events().filter((e) => e.event === 'initialize').every((e) => e.terminal === false) && !events().some((e) => e.event === 'client_call'), events().filter((e) => e.event === 'initialize' || e.event === 'client_call'));

  // 2. On: a command runs through IDX.
  await lab('on');
  const on = await chat('!term echo hello-from-idx');
  await reply(on, 'exit 0 truncated=false');
  const ps = await parts(on.id);
  check('On: the command output is the tool result', ps.some((p) => p.type === 'tool_result' && !p.isError && p.output.includes('hello-from-idx')), ps.filter((p) => p.type === 'tool_result'));
  check('On: a foreground command is not Background work', !ps.some((p) => p.type === 'task'));

  // 3. Background command, then the CLI's later reply and the context reading.
  const bg = await chat('!bg sleep 2; echo bg-finished');
  await until('background row running', async () => (await parts(bg.id)).some((p) => p.type === 'task' && p.status === 'running' && p.background === true), 30000);
  await until('turn done before the command ends', async () => (await statusOf(bg)) === 'done', 30000);
  await until('background row completed with its last line', async () => (await parts(bg.id)).some((p) => p.type === 'task' && p.status === 'completed' && p.summary === 'bg-finished'), 30000);
  await reply(bg, 'background done (0): bg-finished');
  check('the context reading follows usage_update after the turn', (await parts(bg.id)).some((p) => p.type === 'context' && p.usedTokens === 30000 && p.maxTokens === 1048576));
  await until('chat settles (not stuck Working)', async () => (await statusOf(bg)) === 'done', 30000);

  // 4. Off mid-chat: the CLI was already told it can run commands. A new chat would be told terminal:false
  // and would only say "no terminal capability" (step 1). The same chat must refuse the next command out loud.
  await lab('off');
  await host.call('session.send', { id: on.id, input: { text: '!term echo nope' } });
  await reply(on, 'terminal refused');
  check('Off again: the command is refused with the switch named', (await parts(on.id)).some((p) => p.type === 'text' && /Gemini runs commands through IDX/.test(p.text)));
  check('the fake never saw a wrong answer shape', !events().some((e) => e.event === 'bad_answer'), events().filter((e) => e.event === 'bad_answer'));
} catch (e) {
  check('script ran to the end', false, String(e.stack ?? e).slice(0, 600));
} finally {
  host?.close();
  await run?.close().catch(() => undefined);
  const stray = killLeftovers(DIR);
  check('no process left behind', stray.length === 0, stray.map((r) => r.command.slice(0, 120)));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
