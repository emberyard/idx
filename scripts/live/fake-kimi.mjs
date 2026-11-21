#!/usr/bin/env node
// A fake `kimi` (IDX-969). Output formats are copied from the REAL Kimi Code 0.20.1 (captures of 5 Nov 2026 in
// packages/adapter-kimi/src/fixtures/, README.txt there):
//   `--version`  -> "0.20.1"
//   `acp`        -> `initialize` answers the captured bytes (loadSession:true, authMethods[login], agentInfo "Kimi Code CLI" 0.20.1);
//                   `session/new` answers { sessionId, configOptions: [model, thinking, mode selects] } and then available_commands_update;
//                   updates are agent_thought_chunk / agent_message_chunk / tool_call / tool_call_update / available_commands_update /
//                   config_option_update; permission options are approve_once / approve_always / reject (kinds allow_once, allow_always, reject_once);
//                   no usage, cost or context anywhere.
// It REJECTS wrong shapes like the real agent's schema would: initialize without protocolVersion, session/new without an absolute `cwd`
// or without `mcpServers`, session/load without sessionId, session/prompt with an unknown session or a malformed block, set_config_option
// with an unknown configId or a value the select does not list (-32602); an unknown method is -32601. A failed check is also written to FAKE_KIMI_LOG.
// ASSUMED (not captured): signed out, `session/prompt` answers -32000 "Unauthenticated"; `session/cancel` ends a held turn with stopReason cancelled;
// a second prompt mid-turn is answered after the first ends.
// Control: FAKE_KIMI_STATE=signed_out|signed_in (default signed_in), FAKE_KIMI_VERSION, FAKE_KIMI_LOG=<file> (one JSON line per call that matters),
//          FAKE_KIMI_THINKING_OFF_EMPTY=1 (the captured quirk: after thinking=off the next prompt ends end_turn with no chunks).
// Prompts: "!permission <cmd>" asks to run a shell command; "!edit <abs path>" asks to edit a file; "!hold" waits for session/cancel;
//          "!empty" ends end_turn with nothing; "!crash" exits 3; anything else streams a short reply.
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';

const argv = process.argv.slice(2);
const log = (o) => { if (process.env.FAKE_KIMI_LOG) appendFileSync(process.env.FAKE_KIMI_LOG, JSON.stringify({ t: Date.now(), pid: process.pid, ...o }) + '\n'); };
const VERSION = process.env.FAKE_KIMI_VERSION ?? '0.20.1';
if (argv.includes('--version') || argv.includes('-V')) { process.stdout.write(VERSION + '\n'); process.exit(0); }
if (argv[0] === 'doctor') { process.stdout.write('Kimi doctor\n\nAll checked config files are valid.\n'); process.exit(0); }
if (argv[0] !== 'acp') { process.stderr.write(`fake kimi: unsupported arguments ${JSON.stringify(argv)}\n`); process.exit(2); }

const signedIn = process.env.FAKE_KIMI_STATE !== 'signed_out';
const MODELS = [['moonshot-ai/kimi-k2.6', 'kimi-k2.6'], ['moonshot-ai/kimi-k2.7-code-highspeed', 'kimi-k2.7-code-highspeed'], ['moonshot-ai/kimi-k2.7-code', 'kimi-k2.7-code'], ['moonshot-ai/kimi-k2.5', 'kimi-k2.5']];
const MODES = [['default', 'Default', 'Manual approvals; tools execute normally.'], ['plan', 'Plan', 'Read-only planning; no tool execution.'], ['auto', 'Auto', 'Auto-approve safe operations.'], ['yolo', 'YOLO', 'Auto-approve everything.']];
const sessions = new Map();
const options = (s) => [
  { type: 'select', id: 'model', name: 'Model', category: 'model', currentValue: s.model, options: MODELS.map(([value, name]) => ({ value, name })) },
  { type: 'select', id: 'thinking', name: 'Thinking', category: 'thought_level', currentValue: s.thinking, options: [{ value: 'off', name: 'Thinking Off' }, { value: 'on', name: 'Thinking On' }] },
  { type: 'select', id: 'mode', name: 'Mode', category: 'mode', currentValue: s.mode, options: MODES.map(([value, name, description]) => ({ value, name, description })) },
];
const COMMANDS = [{ name: 'compact', description: 'Compact the conversation context', input: { hint: '<optional custom summarization instructions>' } }, { name: 'status', description: 'Show current session status' }, { name: 'usage', description: 'Show session token usage' }, { name: 'help', description: 'Show available ACP commands' }];
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
const upd = (sessionId, update) => out({ method: 'session/update', params: { sessionId, update } });
const err = (id, code, message, why) => { log({ event: 'reject', why: why ?? message }); out({ id, error: { code, message } }); };
const isStr = (v) => typeof v === 'string' && v !== '';
const badBlocks = (pr) => !Array.isArray(pr) || pr.length === 0 || pr.some((b) => !b || typeof b.type !== 'string' || (b.type === 'text' && typeof b.text !== 'string') || (b.type === 'image' && (!isStr(b.data) || !isStr(b.mimeType))));
let nextClientId = 5000;
const asked = new Map();
const askClient = (method, params) => new Promise((resolve) => { const id = ++nextClientId; asked.set(id, resolve); out({ id, method, params }); });
const chunk = (sid, kind, text) => upd(sid, { sessionUpdate: kind, content: { type: 'text', text } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const holds = new Map();

async function prompt(id, p) {
  const s = sessions.get(p.sessionId);
  const texts = p.prompt.filter((b) => b.type === 'text').map((b) => b.text);
  const text = texts.join('\n');
  // A later turn can carry a hidden measured line in an earlier block. The person's message is its own block.
  const said = texts.find((t) => /^!(permission|edit|hold|empty|crash)/.test(t)) ?? text;
  log({ event: 'prompt', sessionId: p.sessionId, model: s.model, mode: s.mode, thinking: s.thinking, text: text.slice(0, 200), blocks: p.prompt.map((b) => b.type) });
  if (!signedIn) return err(id, -32000, 'Unauthenticated', 'signed out (assumed shape)');
  if (/^!crash/.test(said)) process.exit(3);
  if (/^!empty/.test(said) || (process.env.FAKE_KIMI_THINKING_OFF_EMPTY === '1' && s.thinking === 'off')) return out({ id, result: { stopReason: 'end_turn' } });
  if (/^!hold/.test(said)) {
    chunk(p.sessionId, 'agent_thought_chunk', 'Waiting');
    const cancelled = await new Promise((r) => { holds.set(p.sessionId, r); });
    return out({ id, result: { stopReason: cancelled ? 'cancelled' : 'end_turn' } });
  }
  if (s.thinking === 'on') for (const w of ['The', ' user', ' wants', ' a', ' reply', '.']) chunk(p.sessionId, 'agent_thought_chunk', w);
  const perm = /^!permission (.+)$/s.exec(said);
  const edit = /^!edit (\S+)$/.exec(said);
  if (perm || edit) {
    const tcid = `1:${perm ? 'Bash' : 'Edit'}_0_${randomUUID().slice(0, 8)}`;
    upd(p.sessionId, { sessionUpdate: 'tool_call', toolCallId: tcid, title: perm ? 'Bash' : 'Edit', kind: perm ? 'execute' : 'edit', status: 'pending', content: [{ type: 'content', content: { type: 'text', text: '' } }] });
    // The command is known before the question, so Always remembers that command and not every later shell call.
    // IDX-1269: real kimi 0.20.1 (captured again 21 Nov 2026) streams the arguments as text and sends no rawInput for a shell call; the
    // command reaches the client only in the request's text ("Requesting approval to Running: <command>"). An edit keeps its file path.
    upd(p.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: tcid, ...(perm ? {} : { title: `Edit ${edit[1]}`, kind: 'edit', rawInput: { file_path: edit[1] } }), status: 'in_progress', content: [{ type: 'content', content: { type: 'text', text: '{}' } }] });
    const answer = s.mode === 'yolo' ? { outcome: { outcome: 'selected', optionId: 'approve_once' } } : await askClient('session/request_permission', {
      sessionId: p.sessionId,
      options: [{ optionId: 'approve_once', name: 'Approve once', kind: 'allow_once' }, { optionId: 'approve_always', name: 'Approve for this session', kind: 'allow_always' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }],
      toolCall: { toolCallId: tcid, ...(perm ? { title: 'Bash' } : { title: `Edit ${edit[1]}`, kind: 'edit', rawInput: { file_path: edit[1] } }), content: [{ type: 'content', content: { type: 'text', text: `Requesting approval to ${perm ? `Running: ${perm[1]}` : `Edit ${edit[1]}`}` } }] },
    });
    const ok = answer?.outcome?.outcome === 'selected' && answer.outcome.optionId !== 'reject';
    log({ event: 'permission_answer', optionId: answer?.outcome?.optionId ?? null, outcome: answer?.outcome?.outcome ?? null });
    if (ok && edit) upd(p.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: tcid, status: 'completed', content: [{ type: 'diff', path: edit[1], oldText: 'old\n', newText: 'new\n' }] });
    else upd(p.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: tcid, status: ok ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: ok ? 'ok' : 'Tool "Bash" was not run because the user rejected the approval request.' } }] });
    chunk(p.sessionId, 'agent_message_chunk', ok ? 'Done.' : 'I could not run it because you rejected the request.');
    return out({ id, result: { stopReason: 'end_turn' } });
  }
  for (const w of [`Hello from fake Kimi (${s.model.split('/').pop()}, ${s.mode}).`, ` You said: ${text.slice(0, 80)}`]) { chunk(p.sessionId, 'agent_message_chunk', w); await sleep(5); }
  out({ id, result: { stopReason: 'end_turn' } });
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { process.stderr.write('fake kimi: not JSON\n'); return; }
  const { id, method, params } = m;
  if (method === undefined && id !== undefined) { asked.get(id)?.(m.result); asked.delete(id); return; } // client answering a request of ours
  if (method === 'session/cancel') { log({ event: 'cancel' }); holds.get(params?.sessionId)?.(true); holds.delete(params?.sessionId); return; }
  if (id === undefined) return;
  switch (method) {
    case 'initialize':
      if (typeof params?.protocolVersion !== 'number' || typeof params?.clientCapabilities !== 'object' || params.clientCapabilities === null) return err(id, -32602, 'Invalid params: initialize needs protocolVersion and clientCapabilities');
      return out({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: { image: true, audio: false, embeddedContext: true }, mcpCapabilities: { http: true, sse: true }, sessionCapabilities: { list: {}, resume: {} } }, authMethods: [{ id: 'login', type: 'terminal', name: 'Login with Kimi account', description: 'Open the device-code login flow in a terminal.', args: ['--login'], env: {}, _meta: { 'terminal-auth': { type: 'terminal', label: 'Login with Kimi account', command: '/home/user/.kimi-code/bin/kimi', args: ['login'], env: {} } } }], agentInfo: { name: 'Kimi Code CLI', version: VERSION } } });
    case 'session/new': {
      if (!isStr(params?.cwd) || !params.cwd.startsWith('/') || !Array.isArray(params.mcpServers)) return err(id, -32602, 'Invalid params: session/new needs an absolute cwd and mcpServers');
      const sessionId = `session_${randomUUID()}`;
      const s = { model: MODELS[1][0], thinking: 'on', mode: 'default' };
      sessions.set(sessionId, s);
      log({ event: 'session_new', cwd: params.cwd });
      out({ id, result: { sessionId, configOptions: options(s) } });
      return upd(sessionId, { sessionUpdate: 'available_commands_update', availableCommands: COMMANDS });
    }
    case 'session/load': {
      if (!isStr(params?.sessionId) || !isStr(params?.cwd) || !Array.isArray(params.mcpServers)) return err(id, -32602, 'Invalid params: session/load needs sessionId, cwd and mcpServers');
      const s = sessions.get(params.sessionId) ?? { model: MODELS[1][0], thinking: 'on', mode: 'default' };
      sessions.set(params.sessionId, s);
      log({ event: 'session_load', sessionId: params.sessionId });
      out({ id, result: { configOptions: options(s) } });
      return upd(params.sessionId, { sessionUpdate: 'available_commands_update', availableCommands: COMMANDS });
    }
    case 'session/set_config_option': {
      const s = sessions.get(params?.sessionId);
      if (!s) return err(id, -32602, 'Invalid params: unknown session');
      const sel = options(s).find((o) => o.id === params.configId);
      if (!sel || !sel.options.some((o) => o.value === params.value)) return err(id, -32602, `Invalid params: ${params.configId}=${params.value}`);
      s[params.configId] = params.value;
      log({ event: 'set_config_option', configId: params.configId, value: params.value });
      const all = options(s);
      upd(params.sessionId, { sessionUpdate: 'config_option_update', configOptions: all });
      return out({ id, result: { configOptions: all } });
    }
    case 'session/prompt':
      if (!sessions.has(params?.sessionId)) return err(id, -32602, 'Invalid params: unknown session');
      if (badBlocks(params.prompt)) return err(id, -32602, 'Invalid params: malformed prompt blocks');
      return void prompt(id, params);
    default:
      return err(id, -32601, `Method not found: ${method}`);
  }
});
