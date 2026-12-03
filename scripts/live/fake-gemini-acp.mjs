#!/usr/bin/env node
// A fake `gemini` for the lifecycle check (IDX-157/158): `--version` answers a verified version; `--acp` behaves like the
// real CLI's process pair: the parent relaunches itself as a child `node` (stdio inherited) and waits, and the child
// speaks ACP (initialize, session/new|load, set_mode/set_model, prompt with one agent_message_chunk). Like the real
// pair, a SIGTERM to the parent alone leaves the child running: only a process-group kill ends both.
// Each child holds FAKE_CLI_MB (default 60) MB of touched memory. Starts are logged to $FAKE_GEMINI_LOG.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
// idx-fake-lifeline v1 (ticket 1377; canonical text: scripts/live/fake-lifeline.mjs, kept identical by packages/protocol/test/fake-lifeline.test.ts).
// This fake ends itself when its parent goes away or after IDX_FAKE_MAX_LIFE_MS (default 30 min); IDX_KEEPALIVE is the `node -e` source for a child that does the same.
const IDX_KEEPALIVE = "/*idx-fake-keepalive*/const idxP=process.ppid;setInterval(()=>{if(process.ppid!==idxP||(process.ppid===1&&process.platform==='darwin'))process.exit(0)},2000);setTimeout(()=>process.exit(0),Number(process.env.IDX_FAKE_MAX_LIFE_MS)||1800000)";
{ const p = process.ppid; setInterval(() => { if (process.ppid !== p || (process.ppid === 1 && process.platform === 'darwin')) process.exit(0); }, 2000).unref(); setTimeout(() => process.exit(0), Number(process.env.IDX_FAKE_MAX_LIFE_MS) || 1800000).unref(); }

const argv = process.argv.slice(2);
if (argv.includes('--version')) { process.stdout.write('0.64.0\n'); process.exit(0); }
// ticket 178: the real Gemini 0.65.0 TUI screens (footer mode, the open Always allow choice, /policies list).
const TUI_FIXTURE = new URL('../../packages/protocol/test/fixtures/gemini-0.65.0-tui.txt', import.meta.url);
const tuiScreens = () => Object.fromEntries(readFileSync(TUI_FIXTURE, 'utf8').split(/^=== (\w+) ===$/m).slice(1)
  .reduce((rows, part, i, all) => (i % 2 === 0 ? rows.concat([[part, (all[i + 1] ?? '').trim()]]) : rows), [])
  .map(([name, body]) => [name, body]));
if (argv.includes('--print-tui-fixtures')) {
  const screens = tuiScreens();
  const name = argv[argv.indexOf('--print-tui-fixtures') + 1];
  process.stdout.write(name && screens[name] ? screens[name] + '\n' : Object.values(screens).join('\n'));
  process.exit(0);
}
const badPrompt = (pr) => !Array.isArray(pr) || pr.length === 0 || pr.some((b) => !b || typeof b.type !== 'string' || (b.type === 'text' && typeof b.text !== 'string') || (b.type === 'text' && MERGED_SHAPE.test(b.text)));
// IDX-1626: the person's messages are never joined with a bare `---` line (the old Esc shape): the agent refuses it.
var MERGED_SHAPE = /(^|\n)---(\n|$)/;
const blocksOf = (pr) => (pr ?? []).map((b) => (b?.type === 'text' ? { type: 'text', text: String(b.text).slice(0, 4000) } : { type: b?.type }));
const log = (o) => { if (process.env.FAKE_GEMINI_LOG) appendFileSync(process.env.FAKE_GEMINI_LOG, JSON.stringify({ t: Date.now(), pid: process.pid, ...o }) + '\n'); };

// IDX-713 start faults run in this process, before the child relaunch. The relaunch is a second Node boot; on this Mac
// that boot alone used the whole 1.5s silence window (garbage measured at 1506ms), so a fault looked like a hang.
//   hang = stays up and says nothing · garbage = prints non-protocol lines, then stays up · silent = exits 0, printing nothing ·
//   garbage-exit = prints non-protocol lines and exits 0 · (anything else / absent = the normal parent/child ACP pair).
const startFault = () => {
  const f = process.env.FAKE_GEMINI_START_FILE;
  const mode = (f && existsSync(f) ? readFileSync(f, 'utf8').trim() : '') || process.env.FAKE_GEMINI_START || '';
  if (!mode) return false;
  log({ event: 'start_fault', mode });
  if (mode === 'silent') process.exit(0);
  if (mode === 'garbage' || mode === 'garbage-exit') {
    process.stdout.write('Welcome to Gemini CLI v9.9 (fake)\nloading your workspace... ok\nsegmentation fault (core dumped)\n');
    if (mode === 'garbage-exit') process.exit(0);
  }
  if (mode === 'hang' || mode === 'garbage') { process.on('SIGTERM', () => process.exit(143)); setInterval(() => undefined, 1 << 30); return true; }
  return false;
};

if (!process.env.FAKE_GEMINI_CHILD) {
  if (startFault()) await new Promise(() => undefined);
  const child = spawn(process.execPath, ['--max-old-space-size=4096', fileURLToPath(import.meta.url), ...argv], { stdio: 'inherit', env: { ...process.env, FAKE_GEMINI_CHILD: '1' } });
  log({ event: 'parent', childPid: child.pid, cwd: process.cwd() }); // cwd: a catalog probe runs under the data root, a chat in its project
  child.on('exit', (code) => process.exit(code ?? 0));
  // No SIGTERM forwarding (the worst case): the default action ends the parent and orphans the child.
} else {
  if (startFault()) await new Promise(() => undefined);
  const ballast = Buffer.alloc(Number(process.env.FAKE_CLI_MB ?? 60) * 1024 * 1024, 1);
  const send = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
  // ticket 166: the model each session runs (like the real CLI: starts on `auto`, session/set_model changes it, any id taken).
  const current = new Map();
  // IDX-218: a prompt `!permission <command>` asks the client (session/request_permission) the way the real CLI does for a
  // shell tool, waits for the answer, then replies with it, so the approval card of a Gemini chat can be shown live.
  const asked = new Map();
  let askId = 9000;
  const askPermission = (sessionId, command) => new Promise((resolve) => {
    const id = ++askId;
    asked.set(id, resolve);
    send({ id, method: 'session/request_permission', params: { sessionId,
      options: [{ optionId: 'proceed_always', name: 'Allow for this session', kind: 'allow_always' }, { optionId: 'proceed_once', name: 'Allow', kind: 'allow_once' }, { optionId: 'cancel', name: 'Reject', kind: 'reject_once' }],
      toolCall: { toolCallId: `run_shell_command__run_shell_command_${Date.now()}_0`, status: 'pending', title: command, kind: 'execute', content: [] } } });
  });
  // IDX-238: requests this agent makes of the client beyond permission (terminal/*), with the answer shape checked the way the ACP schema
  // says (a client that answers `terminal/create` with no terminalId, or `terminal/kill` with null, is a bug the fake must expose).
  const calls = new Map();
  let callId = 20000;
  const SHAPES = {
    'terminal/create': (r) => typeof r?.terminalId === 'string' && r.terminalId !== '',
    'terminal/output': (r) => typeof r?.output === 'string' && typeof r.truncated === 'boolean' && (r.exitStatus === undefined || (r.exitStatus && 'exitCode' in r.exitStatus && 'signal' in r.exitStatus)),
    'terminal/wait_for_exit': (r) => !!r && typeof r === 'object' && 'exitCode' in r && 'signal' in r,
    'terminal/kill': (r) => !!r && typeof r === 'object' && !Array.isArray(r),
    'terminal/release': (r) => !!r && typeof r === 'object' && !Array.isArray(r),
  };
  const callClient = (method, params) => new Promise((resolve) => {
    const id = ++callId;
    calls.set(id, { method, resolve });
    log({ event: 'client_call', method, params });
    send({ id, method, params });
  }).then((m) => {
    if (m.error) { log({ event: 'client_error', method, error: m.error }); return { error: m.error }; }
    if (!SHAPES[method]?.(m.result)) { log({ event: 'bad_answer', method, answer: m.result }); process.stderr.write(`fake: wrong ${method} answer shape ${JSON.stringify(m.result)}\n`); return { error: { code: -32603, message: `bad ${method} answer` } }; }
    return { result: m.result };
  });
  const caps = new Map(); // sessionId -> client capabilities (from initialize)
  let clientCaps = {};
  const update = (sessionId, u) => send({ method: 'session/update', params: { sessionId, update: u } });
  const held = new Map(); // sessionId -> end the held prompt (stopReason)
  // IDX-625: the folder each session runs in (session/new|load `cwd`), for `!write` (a file change with no tool event, like a shell command).
  const cwds = new Map();
  const modelOf = (sid) => current.get(sid) ?? 'auto';
  const setup = (sessionId) => ({
    sessionId,
    modes: { availableModes: [{ id: 'default', name: 'Default' }, { id: 'autoEdit', name: 'Auto Edit' }, { id: 'yolo', name: 'YOLO' }, { id: 'plan', name: 'Plan' }], currentModeId: 'default' },
    models: { availableModels: [{ modelId: 'auto', name: 'Auto' }, { modelId: 'fake-gemini-pro', name: 'fake-gemini-pro' }, { modelId: 'fake-gemini-flash', name: 'fake-gemini-flash' }], currentModelId: modelOf(sessionId) },
  });
  const commands = (sessionId) => send({ method: 'session/update', params: { sessionId, update: { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'memory', description: 'Manage memory.' }] } } });
  createInterface({ input: process.stdin }).on('line', async (line) => {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (m.id !== undefined && !m.method && calls.has(m.id)) { calls.get(m.id).resolve(m); calls.delete(m.id); return; }
    if (m.id !== undefined && !m.method) {
    // IDX-660: only an option this request offered (Cursor: never allow-always), or cancelled; anything else is a wrong shape.
    const o = m.result?.outcome; const ok = !!o && (o.outcome === 'cancelled' || (o.outcome === 'selected' && ['proceed_always','proceed_once','cancel'].includes(o.optionId)));
    if (asked.has(m.id) && !ok) { log({ event: 'bad_answer', answer: m.result }); process.stderr.write(`fake: wrong permission answer shape ${JSON.stringify(m.result)}\n`); }
    asked.get(m.id)?.(m.result); asked.delete(m.id); return;
  } // IDX-218: the answer to our permission request
    // ticket 199: like the real 0.64 ACP agent, `session/cancel` ends the running prompt, and a SECOND `session/prompt` aborts the
    // one still running (`pendingPrompt?.abort()`) instead of folding into it: there is no mid-turn input.
    if (m.method === 'session/cancel') { held.get(m.params?.sessionId)?.('cancelled'); return; }
    if (m.id === undefined || !m.method) return; // notifications
    const p = m.params ?? {};
    switch (m.method) {
      case 'initialize':
        // IDX-238: like the real agent, a malformed initialize is refused; the declared capabilities decide whether terminal/* is used.
        if (typeof p.protocolVersion !== 'number' || (p.clientCapabilities !== undefined && (typeof p.clientCapabilities !== 'object' || p.clientCapabilities === null || (p.clientCapabilities.terminal !== undefined && typeof p.clientCapabilities.terminal !== 'boolean')))) { log({ event: 'initialize_rejected' }); send({ id: m.id, error: { code: -32602, message: 'Invalid params: initialize' } }); break; }
        clientCaps = p.clientCapabilities ?? {};
        log({ event: 'initialize', terminal: clientCaps.terminal, fs: clientCaps.fs });
        send({ id: m.id, result: { protocolVersion: 1, authMethods: [], agentInfo: { name: 'gemini-cli', title: 'Gemini CLI', version: '0.64.0' }, agentCapabilities: { loadSession: true, promptCapabilities: { image: true } } } });
        break;
      case 'session/new': {
        const id = randomUUID();
        if (typeof p.cwd === 'string') cwds.set(id, p.cwd);
        log({ event: 'start', mode: 'new', sessionId: id });
        send({ id: m.id, result: setup(id) });
        commands(id);
        break;
      }
      case 'session/load':
        if (typeof p.cwd === 'string') cwds.set(p.sessionId, p.cwd);
        log({ event: 'start', mode: 'load', sessionId: p.sessionId });
        send({ id: m.id, result: setup(p.sessionId) });
        commands(p.sessionId); // like the real CLI: the commands update follows (and ends) the history replay
        break;
      case 'session/set_mode': // IDX-739: logged so a check can prove Bypass never asks for yolo
        log({ event: 'set_mode', sessionId: p.sessionId, modeId: p.modeId });
        send({ id: m.id, result: {} });
        break;
      case 'session/set_model':
        current.set(p.sessionId, p.modelId);
        log({ event: 'set_model', sessionId: p.sessionId, modelId: p.modelId });
        send({ id: m.id, result: {} });
        break;
      case 'session/prompt': {
        // IDX-547: like the real agent, a malformed prompt is refused (a fake that accepts any shape hides delivery bugs).
        if (badPrompt(p.prompt)) { log({ event: 'prompt_rejected' }); send({ id: m.id, error: { code: -32602, message: 'Invalid params: prompt must be an array of content blocks' } }); break; }
        const text = String((p.prompt ?? []).filter((b) => b?.type === 'text').at(-1)?.text ?? ''); // IDX-547/660/662: the user's text is the last block (Working rules and hidden context come first)
        const aborted = held.has(p.sessionId);
        log({ event: 'prompt', sessionId: p.sessionId, text: text.slice(0, 60), abortedPrevious: aborted, blocks: blocksOf(p.prompt) });
        if (aborted) held.get(p.sessionId)('cancelled');
        // IDX-728: `!quota` answers the prompt with the error shape the real Gemini ACP agent uses for an exhausted quota (a 429 in the message).
        if (text.startsWith('!quota')) { log({ event: 'quota', sessionId: p.sessionId }); send({ id: m.id, error: { code: -32603, message: 'Internal error: [429 Too Many Requests] Resource has been exhausted (e.g. check quota).' } }); break; }
        if (text.startsWith('!hold')) {
          // A long turn: runs until cancelled (or the next prompt aborts it), or $FAKE_HOLD_MS.
          const timer = setTimeout(() => held.get(p.sessionId)?.('end_turn'), Number(process.env.FAKE_HOLD_MS ?? 20000));
          held.set(p.sessionId, (stopReason) => { clearTimeout(timer); held.delete(p.sessionId); send({ id: m.id, result: { stopReason } }); });
          break;
        }
        if (text.startsWith('!tui')) {
          const name = text.slice('!tui'.length).trim() || 'yolo';
          const screen = tuiScreens()[name] ?? tuiScreens().yolo;
          send({ method: 'session/update', params: { sessionId: p.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: screen } } } });
          send({ id: m.id, result: { stopReason: 'end_turn' } });
          break;
        }
        if (text.startsWith('!permission')) {
          void askPermission(p.sessionId, text.slice('!permission'.length).trim() || 'true').then((a) => {
            send({ method: 'session/update', params: { sessionId: p.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `permission ${a?.outcome === 'selected' ? a.optionId : 'cancelled'}` } } } });
            send({ id: m.id, result: { stopReason: 'end_turn' } });
          });
          break;
        }
        // IDX-625: `!write <file> <text>[; <file> <text>]` writes inside the session folder and says nothing about it (no tool event).
        if (text.startsWith('!write ')) {
          const cwd = cwds.get(p.sessionId);
          for (const part of text.slice('!write '.length).split(';')) {
            const w = /^\s*(\S+)\s(.*)$/s.exec(part);
            if (!cwd || !w) continue;
            const file = join(cwd, w[1]);
            const rel = relative(cwd, file);
            if (rel.startsWith('..') || isAbsolute(rel)) continue;
            writeFileSync(file, w[2]);
            log({ event: 'write', sessionId: p.sessionId, file: rel });
          }
        }
        // IDX-238: `!term <shell line>` / `!termargs <program> <args…>` run a command through the client's terminal/* methods (only when it declared
        // `terminal: true`; otherwise the agent says so, as the real CLI would run the command itself), show it as a tool step, then reply.
        // `!bg <shell line>` starts one and ends the turn with it still running; when it ends the agent speaks up with no prompt running.
        const termMatch = /^!(term|termargs|bg)\s+(.*)$/s.exec(text);
        if (termMatch) {
          const [, kind, rest] = termMatch;
          if (clientCaps.terminal !== true) {
            update(p.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'no terminal capability' } });
            send({ id: m.id, result: { stopReason: 'end_turn' } });
            break;
          }
          const parts = rest.trim().split(/\s+/);
          const params = kind === 'termargs' ? { sessionId: p.sessionId, command: parts[0], args: parts.slice(1), outputByteLimit: Number(process.env.FAKE_TERM_LIMIT ?? 65536) } : { sessionId: p.sessionId, command: rest.trim(), cwd: cwds.get(p.sessionId) };
          const toolCallId = `run_shell_command__run_shell_command_${Date.now()}_0`;
          const made = await callClient('terminal/create', params);
          if (made.error) { update(p.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `terminal refused: ${made.error.message}` } }); send({ id: m.id, result: { stopReason: 'end_turn' } }); break; }
          const terminalId = made.result.terminalId;
          update(p.sessionId, { sessionUpdate: 'tool_call', toolCallId, status: 'in_progress', title: rest.trim(), kind: 'execute', content: [{ type: 'terminal', terminalId }] });
          const finish = async () => {
            const out = await callClient('terminal/output', { sessionId: p.sessionId, terminalId });
            return out;
          };
          if (kind === 'bg') {
            update(p.sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', content: [{ type: 'terminal', terminalId }] });
            update(p.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'started in the background' } });
            send({ id: m.id, result: { stopReason: 'end_turn' } });
            // The command ends on its own; the agent then reads it and speaks up with no prompt running (an update after the turn).
            void callClient('terminal/wait_for_exit', { sessionId: p.sessionId, terminalId }).then(async (x) => {
              const out = await finish();
              update(p.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `background done (${x.result?.exitCode}): ${String(out.result?.output ?? '').trim().slice(-60)}` } });
              update(p.sessionId, { sessionUpdate: 'usage_update', used: 30000, size: 1048576 });
              await callClient('terminal/release', { sessionId: p.sessionId, terminalId });
            });
            break;
          }
          const exit = await callClient('terminal/wait_for_exit', { sessionId: p.sessionId, terminalId });
          const out = await finish();
          update(p.sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: exit.result?.exitCode === 0 ? 'completed' : 'failed', content: [{ type: 'terminal', terminalId }] });
          await callClient('terminal/release', { sessionId: p.sessionId, terminalId });
          update(p.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `exit ${exit.result?.exitCode} truncated=${out.result?.truncated} out=${String(out.result?.output ?? '').trim().slice(-80)}` } });
          send({ id: m.id, result: { stopReason: 'end_turn' } });
          break;
        }
        // Auto routes to a real model per turn (reported in the response's model_usage, like the real CLI's ACP agent).
        const ran = modelOf(p.sessionId) === 'auto' ? 'fake-gemini-flash' : modelOf(p.sessionId);
        send({ method: 'session/update', params: { sessionId: p.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `fake gemini reply to: ${text.slice(0, 60)}` } } } });
        // IDX-238: as in the 0.65.0 capture, `usage_update` { used, size } follows the text, and the result carries `usage` beside `_meta.quota`.
        // `!badusage` sends a reading the client must skip (not a number, zero window).
        update(p.sessionId, text.startsWith('!badusage') ? { sessionUpdate: 'usage_update', used: 'x', size: 0 } : { sessionUpdate: 'usage_update', used: 20847, size: 1048576 });
        send({ id: m.id, result: { stopReason: 'end_turn', usage: { inputTokens: 5, outputTokens: 3, thoughtTokens: 2, cachedReadTokens: 0, totalTokens: 8 }, _meta: { quota: { token_count: { input_tokens: 5, output_tokens: 3 }, model_usage: [{ model: ran, token_count: { input_tokens: 5, output_tokens: 3 } }] } } } });
        // `!late` also speaks after the turn ended (an update with no prompt running).
        if (text.startsWith('!late')) setTimeout(() => { update(p.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'late words' } }); update(p.sessionId, { sessionUpdate: 'usage_update', used: 21000, size: 1048576 }); }, 100);
        log({ event: 'turn', sessionId: p.sessionId, requested: modelOf(p.sessionId), ran });
        break;
      }
      default:
        send({ id: m.id, result: {} });
    }
  }).on('close', () => process.exit(0));
  void ballast;
}
