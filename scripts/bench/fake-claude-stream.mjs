#!/usr/bin/env node
// IDX-254: a fake `claude` for `pnpm bench:chat` (fake mode). Speaks the Agent SDK's stream-json protocol like
// scripts/live/fake-claude-sdk.mjs, but streams a reply as text deltas after a fixed delay and stamps every
// boundary crossing in $FAKE_CLAUDE_LOG, so the bench can subtract the (known) CLI part and report IDX's own overhead.
// No model, no sign-in, no transcript on disk.
import { appendFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';

const argv = process.argv.slice(2);
if (argv.includes('--version')) { process.stdout.write('2.1.295 (Claude Code)\n'); process.exit(0); }
if (argv[0] === 'auth') { process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'fake@example.invalid' }) + '\n'); process.exit(0); }
const now = () => performance.timeOrigin + performance.now();
const log = (o) => { if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ pid: process.pid, t: now(), ...o }) + '\n'); };
const FIRST_MS = Number(process.env.FAKE_FIRST_MS ?? 40);
const DELTAS = Number(process.env.FAKE_DELTAS ?? 40);
const EVERY_MS = Number(process.env.FAKE_DELTA_EVERY_MS ?? 8);
const sessionId = (argv.find((a) => a.startsWith('--session-id=')) ?? '').slice(13) || randomUUID();
const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const state = (s) => { if (process.env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS) send({ type: 'system', subtype: 'session_state_changed', state: s, session_id: sessionId, uuid: randomUUID() }); };
const text = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b?.type === 'text' ? b.text : '')).join('') : '');
let inited = false; let queue = Promise.resolve();

createInterface({ input: process.stdin }).on('line', (line) => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.type === 'control_request') {
    const initialize = m.request?.subtype === 'initialize';
    send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: initialize ? { commands: [], agents: [], output_style: 'default', available_output_styles: ['default'], models: [{ value: 'default', displayName: 'Default', description: 'Fake' }], account: { email: 'fake@example.invalid', subscriptionType: 'max' } } : {} } });
    return;
  }
  if (m.type !== 'user') return;
  log({ event: 'in' });
  queue = queue.then(async () => {
    if (!inited) { inited = true; send({ type: 'system', subtype: 'init', session_id: sessionId, model: 'fake', permissionMode: 'default', claude_code_version: '2.1.295', slash_commands: [], tools: [], mcp_servers: [], cwd: process.cwd(), apiKeySource: 'none', output_style: 'default', uuid: randomUUID() }); }
    state('running');
    const uuid = m.uuid ?? randomUUID();
    send({ type: 'user', message: m.message, parent_tool_use_id: null, session_id: sessionId, uuid, isReplay: true });
    await sleep(FIRST_MS);
    const msgId = `msg_${randomUUID()}`;
    send({ type: 'stream_event', event: { type: 'message_start', message: { id: msgId, type: 'message', role: 'assistant', model: 'fake', content: [] } }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
    send({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
    let full = '';
    for (let i = 0; i < DELTAS; i++) {
      const piece = `word${i} `; full += piece;
      if (i === 0) log({ event: 'firstDelta' });
      send({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
      if (i === DELTAS - 1) log({ event: 'lastDelta' });
      await sleep(EVERY_MS);
    }
    send({ type: 'assistant', message: { id: msgId, type: 'message', role: 'assistant', model: 'fake', content: [{ type: 'text', text: full }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
    send({ type: 'result', subtype: 'success', is_error: false, duration_ms: 5, duration_api_ms: 5, num_turns: 1, result: full, session_id: sessionId, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, modelUsage: {}, permission_denials: [], uuid: randomUUID() });
    state('idle');
    log({ event: 'result' });
  });
}).on('close', () => process.exit(0));
process.on('SIGTERM', () => process.exit(143));
