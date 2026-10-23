#!/usr/bin/env node
// IDX-458: a FAKE `grok` for tests and live checks. It never touches the network or ~/.grok. It speaks the ACP subset
// `grok agent --no-leader stdio` speaks (docs/adapters/grok.md): initialize (authMethods + _meta.defaultAuthMethodId),
// authenticate, session/new|load|prompt|cancel|set_mode|set_model, session/request_permission, session/update, and it
// records the ext notification x.ai/yolo_mode_changed. Shapes come from the docs and xai-grok-shell source, NOT from a live run.
//
// Prompts: `!permission <cmd>` asks for approval then answers with the outcome · `!edit` a diff tool call · `!slow` holds until
// session/cancel · `!fail` a rate-limit error · anything else: thought, a read tool call, text, usage.
// Env: FAKE_GROK_AUTH=none or FAKE_GROK_AUTH_FILE=<file holding "none"> (only the browser method: "not signed in") · FAKE_GROK_LOG=<file> (JSON lines of what happened).
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';

const argv = process.argv.slice(2);
if (argv.includes('--version')) { process.stdout.write('grok 0.2.99 (fake)\n'); process.exit(0); }
const log = (o) => { if (process.env.FAKE_GROK_LOG) appendFileSync(process.env.FAKE_GROK_LOG, JSON.stringify({ t: Date.now(), pid: process.pid, ...o }) + '\n'); };
if (argv.join(' ') !== 'agent --no-leader stdio') { process.stderr.write(`fake grok: unexpected args ${argv.join(' ')}\n`); process.exit(2); }
log({ event: 'spawn', argv, env: Object.fromEntries(['GROK_TELEMETRY_ENABLED', 'GROK_TELEMETRY_TRACE_UPLOAD', 'GROK_TELEMETRY_MIXPANEL_ENABLED', 'GROK_EXTERNAL_OTEL', 'GROK_DISABLE_AUTOUPDATER', 'XAI_API_KEY'].map((k) => [k, process.env[k] === undefined ? null : k === 'XAI_API_KEY' ? '(set)' : process.env[k]])) });

const send = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
const MODELS = [{ modelId: 'fake-grok-a', name: 'Fake Grok A' }, { modelId: 'fake-grok-b', name: 'Fake Grok B' }];
const sessions = new Map(); // id -> { model, mode }
const held = new Map();
const asked = new Map();
let askId = 9000;
const update = (sessionId, u) => send({ method: 'session/update', params: { sessionId, update: u } });
const ask = (sessionId, toolCall) => new Promise((resolve) => {
  const id = ++askId;
  asked.set(id, resolve);
  send({ id, method: 'session/request_permission', params: { sessionId, toolCall, options: [
    { optionId: 'allow_always', name: 'Always allow', kind: 'allow_always' }, { optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }] } });
});
const setup = (sessionId, meta) => {
  const s = sessions.get(sessionId) ?? { model: 'fake-grok-a', mode: 'default' };
  sessions.set(sessionId, s);
  log({ event: 'session', sessionId, meta });
  return { sessionId, modes: { availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan' }], currentModeId: s.mode }, models: { availableModels: MODELS, currentModelId: s.model } };
};

createInterface({ input: process.stdin }).on('line', async (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.id !== undefined && !m.method) { asked.get(m.id)?.(m.result); asked.delete(m.id); return; }
  if (m.method === 'session/cancel') { held.get(m.params?.sessionId)?.('cancelled'); return; }
  if (m.method === 'x.ai/yolo_mode_changed') { log({ event: 'mode_changed', params: m.params }); return; }
  if (m.id === undefined || !m.method) return;
  const p = m.params ?? {};
  switch (m.method) {
    case 'initialize': {
      log({ event: 'initialize', meta: p._meta, caps: p.clientCapabilities });
      // A live run flips sign-in while the app runs: FAKE_GROK_AUTH_FILE holds "none" while signed out.
      const file = process.env.FAKE_GROK_AUTH_FILE;
      const none = process.env.FAKE_GROK_AUTH === 'none' || (!!file && existsSync(file) && readFileSync(file, 'utf8').trim() === 'none');
      send({ id: m.id, result: { protocolVersion: 1, authMethods: none ? [{ id: 'grok.com', name: 'Sign in with grok.com' }] : [{ id: 'cached_token', name: 'Saved login' }],
        agentInfo: { name: 'grok', title: 'Grok', version: '0.2.99' }, agentCapabilities: { loadSession: true, promptCapabilities: { image: true } }, _meta: none ? {} : { defaultAuthMethodId: 'cached_token' } } });
      break;
    }
    case 'authenticate': log({ event: 'authenticate', methodId: p.methodId }); send({ id: m.id, result: {} }); break;
    case 'session/new': { const id = randomUUID(); send({ id: m.id, result: setup(id, p._meta) }); update(id, { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'review', description: 'Review changes.' }] }); break; }
    case 'session/load': send({ id: m.id, result: setup(p.sessionId, p._meta) }); update(p.sessionId, { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'review', description: 'Review changes.' }] }); break;
    case 'session/set_mode': { const s = sessions.get(p.sessionId); if (s) s.mode = p.modeId; log({ event: 'set_mode', modeId: p.modeId }); send({ id: m.id, result: {} }); break; }
    case 'session/set_model': {
      if (!MODELS.some((x) => x.modelId === p.modelId)) { send({ id: m.id, error: { code: -32602, message: `unknown model ${p.modelId}` } }); break; }
      const s = sessions.get(p.sessionId); if (s) s.model = p.modelId; log({ event: 'set_model', modelId: p.modelId }); send({ id: m.id, result: {} }); break;
    }
    case 'session/prompt': {
      const sid = p.sessionId;
      const text = (p.prompt ?? []).map((b) => b?.text ?? '').join('');
      log({ event: 'prompt', text: text.slice(0, 80), model: sessions.get(sid)?.model });
      const done = (stopReason, usage = true) => send({ id: m.id, result: { stopReason, _meta: usage ? { usage: { inputTokens: 120, outputTokens: 30, cacheReadInputTokens: 10 } } : {} } });
      if (text.startsWith('!slow')) {
        update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'working…' } });
        held.set(sid, (r) => { held.delete(sid); done(r, false); });
        break;
      }
      if (text.startsWith('!fail')) { send({ id: m.id, error: { code: -32603, message: 'Internal error: 429 rate limit exceeded' } }); break; }
      if (text.startsWith('!permission')) {
        const cmd = text.slice('!permission'.length).trim() || 'echo hi';
        update(sid, { sessionUpdate: 'tool_call', toolCallId: 'call_p', title: 'Run command', kind: 'execute', status: 'pending', rawInput: { command: cmd }, _meta: { toolName: 'run_terminal_cmd' } });
        const r = await ask(sid, { toolCallId: 'call_p', title: 'Run command', kind: 'execute', status: 'pending', rawInput: { command: cmd }, _meta: { toolName: 'run_terminal_cmd' } });
        const allowed = r?.outcome?.outcome === 'selected' && r.outcome.optionId !== 'reject';
        log({ event: 'permission_answer', allowed, optionId: r?.outcome?.optionId ?? null });
        update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'call_p', status: allowed ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: allowed ? 'hi' : 'rejected' } }] });
        update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: allowed ? 'Ran it.' : 'Not allowed.' } });
        done('end_turn');
        break;
      }
      if (text.startsWith('!edit')) {
        const call = { toolCallId: 'call_e', title: 'Edit', kind: 'edit', status: 'pending', rawInput: { path: '/tmp/fake/a.txt' }, _meta: { toolName: 'search_replace' }, content: [{ type: 'diff', path: '/tmp/fake/a.txt', oldText: 'one\n', newText: 'one\ntwo\n' }] };
        update(sid, { sessionUpdate: 'tool_call', ...call });
        const r = await ask(sid, call);
        log({ event: 'permission_answer', optionId: r?.outcome?.optionId ?? null });
        update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'call_e', status: 'completed', content: call.content });
        update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Edited.' } });
        done('end_turn');
        break;
      }
      update(sid, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Thinking about it. ' } });
      update(sid, { sessionUpdate: 'tool_call', toolCallId: 'call_1', title: 'Read', kind: 'read', status: 'in_progress', rawInput: { path: 'README.md' }, _meta: { toolName: 'read_file' }, content: [], locations: [] });
      update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'completed', content: [], rawOutput: { lines: 42 } });
      update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello from ' } });
      update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `fake Grok (${sessions.get(sid)?.model}).` } });
      done('end_turn');
      break;
    }
    default: send({ id: m.id, error: { code: -32601, message: `unknown method ${m.method}` } });
  }
});
process.stdin.on('end', () => process.exit(0));
