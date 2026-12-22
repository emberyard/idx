#!/usr/bin/env node
// A fake `opencode` (IDX-970). Output formats are copied from the REAL OpenCode 2.2.5 (captures of 5 Nov 2026 in
// packages/adapter-opencode/src/fixtures/, README.txt there). The handshake answers are READ FROM that fixture, so they are the captured bytes:
//   `--version`  -> "opencode v2.2.5"
//   `acp`        -> `initialize` (loadSession:true, authMethods[opencode-login], agentInfo OpenCode 2.2.5);
//                   `session/new` -> { sessionId, configOptions: [model (8 cached rows), mode (build, plan)] }, then available_commands_update, then a
//                   config_option_update with the full model list, the effort select and the mode select;
//                   a prompt streams agent_message_chunk, ends with usage_update { used, size, cost } and a result { stopReason, usage {...} };
//                   tool calls are tool_call kind execute|edit, tool_call_update in_progress..completed;
//                   permission options are once / always / reject (kinds allow_once, allow_always, reject_once).
// Like the real CLI, a shell or edit call asks for permission ONLY when OPENCODE_CONFIG_CONTENT sets permission.bash / permission.edit to "ask"
// (the default config runs them without asking: seen).
// It REJECTS wrong shapes like the real agent's schema would: initialize without protocolVersion, session/new without an absolute `cwd` or without
// `mcpServers`, session/load without sessionId, session/prompt with an unknown session or a malformed block, set_config_option with an unknown
// configId or a value the select does not list (-32602); an unknown method is -32601. A failed check is also written to FAKE_OPENCODE_LOG.
// ASSUMED (not captured): a model with no provider key answers the prompt with -32000 "No API key ..." (FAKE_OPENCODE_STATE=no_key).
// `session/cancel` is captured: the open prompt ends at once with stopReason cancelled.
// IDX-1774, read from the source inside the installed OpenCode 2.5.1 binary (not run): one prompt per session at a time. A second session/prompt while
// one is open is answered at once with an internal error whose text is "Session already has an active ACP prompt: <session id>" (IDX showed it as
// "Internal error: Session already has an active ACP prompt: ses_…" on 16 Dec 2026, so the wire shape is message "Internal error" + data.details).
// The open prompt leaves that slot before its answer is written; session/cancel ends it. A provider content filter ends the prompt with
// stopReason refusal ("provider.content-filter" is mapped to refusal, not to an error).
// FAKE_OPENCODE_STICKY=1 (worst case, NOT seen in the source): a refused prompt keeps the slot until session/cancel.
// FAKE_OPENCODE_BUSY=1: every session/prompt is refused as busy (another holder of the slot that a cancel does not clear).
// IDX-1811, read from the source inside the installed OpenCode 2.5.1 binary (not run): `initialize` answers `_meta: { steering: { supported: true } }` and the
// request `_session/steering { sessionId, prompt: ContentBlock[] }` answers `{ outcome: "injected" }` when a turn runs, else
// `{ outcome: "promptRequired", reason: "noRunningTurn" }`. FAKE_OPENCODE_STEERING=1 turns that on (the default stays the 2.2.5 handshake, which has no steering);
// FAKE_OPENCODE_STEER_NORUN=1 always answers promptRequired (the turn ended before the request arrived); FAKE_OPENCODE_STEER_REFUSE=1 makes the steering request fail with an internal error (a CLI that advertises it but cannot take the message); FAKE_OPENCODE_STEER_UNKNOWN=1 answers an outcome IDX does not know (made up, never seen).
// Control: FAKE_OPENCODE_FIXTURE=<handshake fixture path> (when the script is copied), FAKE_OPENCODE_STATE=no_key|ok (default ok), FAKE_OPENCODE_VERSION, FAKE_OPENCODE_LOG=<file> (one JSON line per call that matters).
// Prompts: "!permission <cmd>" runs a shell command; "!edit <abs path>" writes a file; "!hold" waits for session/cancel; "!empty" ends end_turn with
//          nothing; "!crash" exits 3; "!refuse [ms]" ends with stopReason refusal (after ms, default 0); "!slow <ms>" replies after ms;
//          anything else streams a short reply.
import { appendFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const log = (o) => { if (process.env.FAKE_OPENCODE_LOG) appendFileSync(process.env.FAKE_OPENCODE_LOG, JSON.stringify({ t: Date.now(), pid: process.pid, ...o }) + '\n'); };
const VERSION = process.env.FAKE_OPENCODE_VERSION ?? '2.2.5';
if (argv.includes('--version') || argv.includes('-v')) { process.stdout.write(`opencode v${VERSION}\n`); process.exit(0); }
if (argv[0] !== 'acp') { process.stderr.write(`fake opencode: unsupported arguments ${JSON.stringify(argv)}\n`); process.exit(2); }

const FIX = process.env.FAKE_OPENCODE_FIXTURE ?? fileURLToPath(new URL('../../packages/adapter-opencode/src/fixtures/opencode-2.2.5-handshake.jsonl', import.meta.url)); // a live check copies this script elsewhere and sets the variable
const frames = readFileSync(FIX, 'utf8').split('\n').filter((l) => l.startsWith('< ')).map((l) => JSON.parse(l.slice(2)));
const INIT = frames.find((f) => f.id === 1).result;
const NEW = frames.find((f) => f.id === 2).result;
const FULL = frames.find((f) => f.params?.update?.sessionUpdate === 'config_option_update').params.update.configOptions;
const COMMANDS = frames.find((f) => f.params?.update?.sessionUpdate === 'available_commands_update').params.update.availableCommands;
const EFFORT = FULL.find((o) => o.id === 'effort');
const MODE = FULL.find((o) => o.id === 'mode');

let permissions = {};
try { permissions = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT ?? '{}').permission ?? {}; } catch { process.stderr.write('fake opencode: OPENCODE_CONFIG_CONTENT is not JSON\n'); process.exit(2); }
const STEERING = process.env.FAKE_OPENCODE_STEERING === '1';
const steered = new Map();
const noKey = process.env.FAKE_OPENCODE_STATE === 'no_key';
const sessions = new Map();
const options = (s, full) => [
  { ...(full ? FULL : NEW.configOptions).find((o) => o.id === 'model'), currentValue: s.model },
  ...(full ? [{ ...EFFORT, currentValue: s.effort }] : []),
  { ...MODE, currentValue: s.mode },
];
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
const upd = (sessionId, update) => out({ method: 'session/update', params: { sessionId, update } });
const err = (id, code, message, why) => { log({ event: 'reject', why: why ?? message }); out({ id, error: { code, message } }); };
const isStr = (v) => typeof v === 'string' && v !== '';
const badBlocks = (pr) => !Array.isArray(pr) || pr.length === 0 || pr.some((b) => !b || typeof b.type !== 'string' || (b.type === 'text' && typeof b.text !== 'string') || (b.type === 'image' && (!isStr(b.data) || !isStr(b.mimeType))));
let nextClientId = -1;
const asked = new Map();
const askClient = (method, params) => new Promise((resolve) => { const id = ++nextClientId; asked.set(id, resolve); out({ id, method, params }); });
const chunk = (sid, text) => upd(sid, { sessionUpdate: 'agent_message_chunk', messageId: `msg_${randomUUID().slice(0, 8)}`, content: { type: 'text', text } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const holds = new Map();
/** IDX-1774: the session ids with a prompt open (the real CLI's one-prompt-per-session slot). */
const active = new Set();
const sticky = new Set();
const STICKY = process.env.FAKE_OPENCODE_STICKY === '1';
/** The answer to a prompt: the slot is freed first, as in the real CLI. */
const answer = (sid, msg) => { if (!sticky.has(sid)) active.delete(sid); out(msg); };

async function prompt(id, p) {
  const s = sessions.get(p.sessionId);
  const texts = p.prompt.filter((b) => b.type === 'text').map((b) => b.text);
  const text = texts.join('\n');
  const said = texts.find((t) => /^!(permission|edit|hold|empty|crash|refuse|slow|replay)/.test(t)) ?? text;
  log({ event: 'prompt', sessionId: p.sessionId, model: s.model, mode: s.mode, text: text.slice(0, 200), blocks: p.prompt.map((b) => b.type), permissionEnv: permissions });
  if (noKey && !s.model.startsWith('opencode/')) { active.delete(p.sessionId); return err(id, -32000, `No API key found for provider ${s.model.split('/')[0]}`, 'no key (assumed shape)'); }
  if (/^!crash/.test(said)) process.exit(3);
  if (/^!empty/.test(said)) return answer(p.sessionId, { id, result: { stopReason: 'end_turn' } });
  if (/^!hold/.test(said)) {
    const cancelled = await new Promise((r) => { holds.set(p.sessionId, r); });
    return answer(p.sessionId, { id, result: { stopReason: cancelled ? 'cancelled' : 'end_turn', _meta: {} } });
  }
  const refuse = /^!refuse(?:\s+(\d+))?/.exec(said);
  if (refuse) {
    const cancelled = await new Promise((r) => { holds.set(p.sessionId, r); setTimeout(() => r(false), Number(refuse[1] ?? 0)); });
    holds.delete(p.sessionId);
    if (STICKY && !cancelled) sticky.add(p.sessionId);
    return answer(p.sessionId, { id, result: { stopReason: cancelled ? 'cancelled' : 'refusal', _meta: {} } });
  }
  // IDX-1856: `!replay` plays the frames of a real capture (FAKE_OPENCODE_REPLAY=<fixture>) at their recorded times, scaled by FAKE_OPENCODE_REPLAY_SCALE (default 1).
  if (/^!replay/.test(said)) {
    const scale = Number(process.env.FAKE_OPENCODE_REPLAY_SCALE ?? 1);
    const frames = readFileSync(process.env.FAKE_OPENCODE_REPLAY ?? '', 'utf8').split('\n').map((l) => /^\+(\d+)ms (.*)$/.exec(l)).filter(Boolean).map((m) => ({ at: Number(m[1]) * scale, frame: JSON.parse(m[2]) })).filter((f) => f.frame.method === 'session/update');
    const t0 = Date.now();
    for (const f of frames) {
      await sleep(Math.max(0, f.at - (Date.now() - t0)));
      upd(p.sessionId, f.frame.params.update);
    }
    return answer(p.sessionId, { id, result: { stopReason: 'end_turn', usage: { inputTokens: 20, outputTokens: 10, totalTokens: 30 }, _meta: {} } });
  }
  const slow = /^!slow\s+(\d+)/.exec(said);
  if (slow) await sleep(Number(slow[1]));
  const perm = /^!permission (.+)$/s.exec(said);
  const edit = /^!edit (\S+)$/.exec(said);
  let reply = `Hello from fake OpenCode (${s.model.split('/').pop()}, ${s.mode}).`;
  if (perm || edit) {
    const tcid = `call_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
    const kind = perm ? 'execute' : 'edit';
    const rawInput = perm ? { command: perm[1], cwd: s.cwd } : { path: edit[1], content: 'new\n' };
    upd(p.sessionId, { sessionUpdate: 'tool_call', toolCallId: tcid, name: perm ? 'shell' : 'write', title: perm ? 'shell' : 'write', kind, status: 'pending', locations: [], rawInput: {} });
    upd(p.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: tcid, status: 'in_progress', kind, title: perm ? perm[1] : 'write', locations: [{ path: perm ? s.cwd : edit[1] }], rawInput });
    let ok = true;
    if (s.mode === 'plan' && edit) ok = false; // the plan agent does not edit
    else if ((perm && permissions.bash === 'ask') || (edit && permissions.edit === 'ask')) {
      const answer = await askClient('session/request_permission', {
        sessionId: p.sessionId,
        toolCall: { toolCallId: tcid, name: perm ? 'shell' : 'write', title: perm ? perm[1] : edit[1], kind, status: 'pending', locations: [{ path: perm ? s.cwd : edit[1] }], rawInput, ...(edit ? { content: [{ type: 'diff', path: edit[1], oldText: null, newText: 'new\n' }] } : {}) },
        options: [{ optionId: 'once', kind: 'allow_once', name: 'Allow once' }, { optionId: 'always', kind: 'allow_always', name: 'Always allow' }, { optionId: 'reject', kind: 'reject_once', name: 'Reject' }],
      });
      ok = answer?.outcome?.outcome === 'selected' && answer.outcome.optionId !== 'reject';
      log({ event: 'permission_answer', optionId: answer?.outcome?.optionId ?? null, outcome: answer?.outcome?.outcome ?? null });
    }
    upd(p.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: tcid, status: ok ? 'completed' : 'failed', locations: [{ path: perm ? s.cwd : edit[1] }], content: [{ type: 'content', content: { type: 'text', text: ok ? (perm ? `${s.cwd}\n` : `Created file successfully: ${edit[1].split('/').pop()}`) : 'The user rejected permission to use this tool.' } }], rawOutput: { metadata: { status: ok ? 'completed' : 'failed' } } });
    reply = ok ? 'done' : 'I could not do it because the request was rejected.';
  }
  const extra = steered.get(p.sessionId) ?? [];
  steered.delete(p.sessionId);
  if (extra.length > 0) reply += ` Also read: ${extra.join(' | ')}`;
  for (const w of [reply.slice(0, Math.ceil(reply.length / 2)), reply.slice(Math.ceil(reply.length / 2))]) { chunk(p.sessionId, w); await sleep(5); }
  upd(p.sessionId, { sessionUpdate: 'usage_update', used: 5478, size: 200000, cost: { amount: 0, currency: 'USD' } });
  answer(p.sessionId, { id, result: { stopReason: 'end_turn', usage: { inputTokens: 7420, outputTokens: 42, totalTokens: 10918, cachedReadTokens: 3456 }, _meta: {} } });
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { process.stderr.write('fake opencode: not JSON\n'); return; }
  const { id, method, params } = m;
  if (method === undefined && id !== undefined) { asked.get(id)?.(m.result); asked.delete(id); return; } // client answering a request of ours
  if (method === 'session/cancel') {
    log({ event: 'cancel' });
    // A cancel frees the slot (the real CLI interrupts the prompt); a held prompt answers cancelled.
    if (sticky.delete(params?.sessionId)) active.delete(params?.sessionId);
    holds.get(params?.sessionId)?.(true); holds.delete(params?.sessionId); return;
  }
  if (id === undefined) return;
  switch (method) {
    case 'initialize':
      if (typeof params?.protocolVersion !== 'number' || typeof params?.clientCapabilities !== 'object' || params.clientCapabilities === null) return err(id, -32602, 'Invalid params: initialize needs protocolVersion and clientCapabilities');
      return out({ id, result: { ...INIT, ...(STEERING ? { _meta: { steering: { supported: true } } } : {}), agentInfo: { ...INIT.agentInfo, version: VERSION } } });
    case 'session/new': {
      if (!isStr(params?.cwd) || !params.cwd.startsWith('/') || !Array.isArray(params.mcpServers)) return err(id, -32602, 'Invalid params: session/new needs an absolute cwd and mcpServers');
      const sessionId = `ses_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
      const s = { model: 'opencode/big-pickle', effort: 'default', mode: 'build', cwd: params.cwd };
      sessions.set(sessionId, s);
      log({ event: 'session_new', cwd: params.cwd });
      out({ id, result: { sessionId, configOptions: options(s, false) } });
      upd(sessionId, { sessionUpdate: 'available_commands_update', availableCommands: COMMANDS });
      return void setTimeout(() => upd(sessionId, { sessionUpdate: 'config_option_update', configOptions: options(s, true) }), 150);
    }
    case 'session/load': {
      if (!isStr(params?.sessionId) || !isStr(params?.cwd) || !Array.isArray(params.mcpServers)) return err(id, -32602, 'Invalid params: session/load needs sessionId, cwd and mcpServers');
      const s = sessions.get(params.sessionId) ?? { model: 'opencode/big-pickle', effort: 'default', mode: 'build', cwd: params.cwd };
      sessions.set(params.sessionId, s);
      log({ event: 'session_load', sessionId: params.sessionId });
      out({ id, result: { configOptions: options(s, true) } });
      return upd(params.sessionId, { sessionUpdate: 'available_commands_update', availableCommands: COMMANDS });
    }
    case 'session/set_config_option': {
      const s = sessions.get(params?.sessionId);
      if (!s) return err(id, -32602, 'Invalid params: unknown session');
      const sel = options(s, true).find((o) => o.id === params.configId);
      if (!sel || !sel.options.some((o) => o.value === params.value)) return err(id, -32602, `Invalid params: ${params.configId}=${params.value}`);
      s[params.configId] = params.value;
      log({ event: 'set_config_option', configId: params.configId, value: params.value });
      return out({ id, result: { configOptions: options(s, true) } });
    }
    case '_session/steering': {
      if (!STEERING) return err(id, -32601, `Method not found: ${method}`);
      if (!sessions.has(params?.sessionId)) return err(id, -32602, 'Invalid params: unknown session');
      if (badBlocks(params.prompt)) return err(id, -32602, 'Invalid params: malformed prompt blocks');
      const text = params.prompt.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      if (process.env.FAKE_OPENCODE_STEER_REFUSE === '1') return out({ id, error: { code: -32603, message: 'Internal error' } });
      if (process.env.FAKE_OPENCODE_STEER_UNKNOWN === '1') { log({ event: 'steer_unknown', sessionId: params.sessionId }); return out({ id, result: { outcome: 'deferred' } }); }
      if (!active.has(params.sessionId) || process.env.FAKE_OPENCODE_STEER_NORUN === '1') { log({ event: 'steer_no_turn', sessionId: params.sessionId, text: text.slice(0, 200) }); return out({ id, result: { outcome: 'promptRequired', reason: 'noRunningTurn' } }); }
      steered.set(params.sessionId, [...(steered.get(params.sessionId) ?? []), text]);
      log({ event: 'steer', sessionId: params.sessionId, text: text.slice(0, 200) });
      return out({ id, result: { outcome: 'injected' } });
    }
    case 'session/prompt':
      if (!sessions.has(params?.sessionId)) return err(id, -32602, 'Invalid params: unknown session');
      if (badBlocks(params.prompt)) return err(id, -32602, 'Invalid params: malformed prompt blocks');
      if (active.has(params.sessionId) || process.env.FAKE_OPENCODE_BUSY === '1') {
        log({ event: 'busy', sessionId: params.sessionId });
        return out({ id, error: { code: -32603, message: 'Internal error', data: { details: `Session already has an active ACP prompt: ${params.sessionId}` } } });
      }
      active.add(params.sessionId);
      return void prompt(id, params);
    default:
      return err(id, -32601, `Method not found: ${method}`);
  }
});
