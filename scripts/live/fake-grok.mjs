#!/usr/bin/env node
// IDX-458: a FAKE `grok` for tests and live checks. It never touches the network or ~/.grok. It speaks the ACP subset
// `grok agent --no-leader stdio` speaks (docs/adapters/grok.md), in the shapes of a REAL grok 1.0.67 capture (initialize with
// _meta.modelState, no authenticate needed for a saved login, session/new with models + configOptions, `_x.ai/*` noise,
// prompt result _meta.usage with cost ticks). The permission-request and cancel parts are still from the ACP spec and the source.
// FAKE_GROK_REPLAY_FILE=<file holding a path>: replays the scrubbed real capture (src/fixtures/grok-1.0.67-acp.jsonl) instead.
//
// Prompts: `!permission <cmd>` asks for approval then answers with the outcome · `!edit` a diff tool call · `!slow` holds until
// session/cancel · `!fail` a rate-limit error · `!story` words between steps, the second step held ~4 s (IDX-661) · anything else: thought, a read tool call, text, usage.
// Ticket 499 (shapes from the real capture, grok 1.0.67): models carry `_meta.reasoningEfforts`, session/new returns `configOptions`
// (`model` and `reasoning_effort`, category thought_level), and `session/set_config_option {sessionId, configId, value: "<id>"}` (PLAIN STRING; IDX-503, capture 24 Oct 2026: the docs' nested `{value}` is REJECTED with -32602 "Invalid params ... untagged enum SessionConfigOptionValue") answers the
// complete updated list and mirrors it as a `config_option_update`. A model without supportsReasoningEffort drops an effort (no change).
// FAKE_GROK_NO_COST=1: the turn usage carries no cost (IDX-1519) · FAKE_GROK_NO_EFFORT=1: no model takes an effort, no reasoning_effort option · FAKE_GROK_NO_CONFIG=1: no configOptions at all (set_model only) · FAKE_GROK_REJECT_CONFIG=1: every set_config_option is refused (-32602).
// FAKE_GROK_LOSE_ANSWER=1 / FAKE_GROK_LOSE_ALL=1 (IDX-561): a `!lose` prompt never gets its final answer (LOSE_ALL: no end notices either, cancel ignored).
// IDX-513: `initialize._meta.startupHints.nonInteractive: true` marks the connection headless, as grok's own `-p` sends it (xai-org/grok-build
// headless.rs; session/handle.rs "spawned non-interactive ... headless -p / SDK"). Then, like the real 1.0.70, a command that needs approval is
// REFUSED with the real text and no session/request_permission is sent. Hints that are not an object are ignored ("ignoring startupHints that don't parse").
// IDX-551 START FAULTS (`FAKE_GROK_START=<mode>` or `FAKE_GROK_START_FILE=<file holding a mode>`, read at each spawn; `--version` still answers):
//   hang = stays up and says nothing · garbage = prints non-protocol lines, then stays up · silent = exits 0 at once, printing nothing ·
//   garbage-exit = prints non-protocol lines and exits 0 · (anything else / absent = normal).
// Env: FAKE_GROK_AUTH=none or FAKE_GROK_AUTH_FILE=<file holding "none"> (only the browser method: "not signed in") · FAKE_GROK_LOG=<file> (JSON lines of what happened).
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
// idx-fake-lifeline v1 (ticket 1377; canonical text: scripts/live/fake-lifeline.mjs, kept identical by packages/protocol/test/fake-lifeline.test.ts).
// This fake ends itself when its parent goes away or after IDX_FAKE_MAX_LIFE_MS (default 30 min); IDX_KEEPALIVE is the `node -e` source for a child that does the same.
const IDX_KEEPALIVE = "/*idx-fake-keepalive*/const idxP=process.ppid;setInterval(()=>{if(process.ppid!==idxP||(process.ppid===1&&process.platform==='darwin'))process.exit(0)},2000);setTimeout(()=>process.exit(0),Number(process.env.IDX_FAKE_MAX_LIFE_MS)||1800000)";
{ const p = process.ppid; setInterval(() => { if (process.ppid !== p || (process.ppid === 1 && process.platform === 'darwin')) process.exit(0); }, 2000).unref(); setTimeout(() => process.exit(0), Number(process.env.IDX_FAKE_MAX_LIFE_MS) || 1800000).unref(); }

const argv = process.argv.slice(2);
if (argv.includes('--version')) { process.stdout.write('grok 0.2.99 (fake)\n'); process.exit(0); }
const log = (o) => { if (process.env.FAKE_GROK_LOG) appendFileSync(process.env.FAKE_GROK_LOG, JSON.stringify({ t: Date.now(), pid: process.pid, ...o }) + '\n'); };
// IDX-468: TERMINAL MODE: `grok --resume <id> [--permission-mode m]` is what a chat's Terminal switch runs (the real TUI, here a stand-in).
// It records its argv scrubbed (the session id becomes <id>, plus a short hash to compare with the id the ACP process issued) and the
// privacy / lean env it was given, prints a banner, answers typed lines, and exits on "bye" or SIGTERM (Return to chat closes the tab).
if (argv[0] !== 'agent') {
  const ri = argv.findIndex((a) => a === '--resume' || a === '-r');
  const rid = ri >= 0 ? argv[ri + 1] : null;
  const sha = (x) => createHash('sha1').update(String(x)).digest('hex').slice(0, 10);
  log({ event: 'terminal', argv: argv.map((a) => (a === rid ? '<id>' : a)), resumeIdSha: rid ? sha(rid) : null, cwd: process.cwd().replace(/^.*\/(?=[^/]+$)/, '<cwd>/'), env: Object.fromEntries(['GROK_TELEMETRY_ENABLED', 'GROK_TELEMETRY_TRACE_UPLOAD', 'GROK_TELEMETRY_MIXPANEL_ENABLED', 'GROK_EXTERNAL_OTEL', 'GROK_CLAUDE_MCPS_ENABLED', 'GROK_CLAUDE_SKILLS_ENABLED', 'GROK_CLAUDE_HOOKS_ENABLED'].map((k) => [k, process.env[k] ?? null])) });
  process.on('SIGTERM', () => { log({ event: 'terminal_exit', how: 'SIGTERM' }); process.exit(143); });
  process.on('SIGHUP', () => { log({ event: 'terminal_exit', how: 'SIGHUP' }); process.exit(129); });
  process.stdout.write(`FAKE-GROK-TUI resumed=${rid ? 'yes' : 'no'} args=[${argv.map((a) => (a === rid ? '<id>' : a)).join(' ')}]\n> `);
  createInterface({ input: process.stdin }).on('line', (l) => {
    log({ event: 'terminal_typed', text: l });
    if (l.trim() === 'bye') { log({ event: 'terminal_exit', how: 'bye' }); process.exit(0); }
    // A streamed answer, then quiet: what OutputIdle reads as one working → done turn.
    // ~900 bytes inside the start window: OutputIdle reads 400 bytes after Enter as a turn starting, and 4 s of silence as it ending.
    let n = 0; const t = setInterval(() => { process.stdout.write(`FAKE-GROK-TUI answer part ${++n} ${'.'.repeat(50)}\n`); if (n >= 16) { clearInterval(t); process.stdout.write('> '); } }, 60);
  });
  await new Promise(() => undefined); // stays up until typed "bye" or a signal; the ACP part below never runs in terminal mode
}
if (argv.join(' ') !== 'agent --no-leader stdio') { process.stderr.write(`fake grok: unexpected args ${argv.join(' ')}\n`); process.exit(2); }
log({ event: 'spawn', argv, env: Object.fromEntries(['GROK_TELEMETRY_ENABLED', 'GROK_TELEMETRY_TRACE_UPLOAD', 'GROK_TELEMETRY_MIXPANEL_ENABLED', 'GROK_EXTERNAL_OTEL', 'GROK_DISABLE_AUTOUPDATER', 'GROK_CLAUDE_MCPS_ENABLED', 'GROK_CURSOR_MCPS_ENABLED', 'GROK_CLAUDE_SKILLS_ENABLED', 'GROK_CLAUDE_HOOKS_ENABLED', 'XAI_API_KEY'].map((k) => [k, process.env[k] === undefined ? null : k === 'XAI_API_KEY' ? '(set)' : process.env[k]])) });

{
  const f = process.env.FAKE_GROK_START_FILE;
  const mode = (f && existsSync(f) ? readFileSync(f, 'utf8').trim() : '') || process.env.FAKE_GROK_START || '';
  if (mode) log({ event: 'start_fault', mode });
  if (mode === 'silent') process.exit(0);
  if (mode === 'garbage' || mode === 'garbage-exit') {
    process.stdout.write('Welcome to Grok Build v9.9 (fake)\nloading your workspace... ok\nsegmentation fault (core dumped)\n');
    if (mode === 'garbage-exit') process.exit(0);
  }
  if (mode === 'hang' || mode === 'garbage') { process.on('SIGTERM', () => process.exit(143)); setInterval(() => undefined, 1 << 30); await new Promise(() => undefined); } // a live process that never speaks
}
const send = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
const NO_EFFORT = process.env.FAKE_GROK_NO_EFFORT === '1';
const NO_CONFIG = process.env.FAKE_GROK_NO_CONFIG === '1';
const REJECT_CONFIG = process.env.FAKE_GROK_REJECT_CONFIG === '1';
// IDX-561: lost turn ends. LOSE_ANSWER=1: the turn finishes (text, usage, turn_completed + prompt_complete) but the `session/prompt` answer is never sent.
// LOSE_ALL=1: nothing ends it at all (no notices, no answer) and `session/cancel` is ignored: a wedged agent. Either is for a prompt that starts with `!lose` (any prompt when the value is '*').
const LOSE_ANSWER = process.env.FAKE_GROK_LOSE_ANSWER === '1';
const LOSE_ALL = process.env.FAKE_GROK_LOSE_ALL === '1';
const level = (id, label, def = false) => ({ id, value: id, label, description: `${label} (fake)`, default: def });
const EFFORTS_A = [level('xhigh', 'Extra High'), level('high', 'High', true), level('medium', 'Medium'), level('low', 'Low')];
const EFFORTS_B = [level('high', 'High', true), level('medium', 'Medium'), level('low', 'Low')]; // no xhigh, like the real grok-4.5
const meta = (efforts) => (NO_EFFORT ? { totalContextTokens: 256000, supportsReasoningEffort: false, contextWindows: [256000, 500000] } : { totalContextTokens: 256000, supportsReasoningEffort: true, reasoningEffort: 'high', reasoningEfforts: efforts, contextWindows: [256000, 500000] });
// B stands for a fast tier: its own model row, as the real "Grok 4.7 Fast" is (nothing here says what it costs or which pool it uses).
const MODELS = [{ modelId: 'fake-grok-a', name: 'Fake Grok A', _meta: meta(EFFORTS_A) }, { modelId: 'fake-grok-b', name: 'Fake Grok B Fast', description: 'Fast variant (fake).', _meta: meta(EFFORTS_B) }];
const effortsOf = (modelId) => (MODELS.find((x) => x.modelId === modelId)?._meta.reasoningEfforts ?? []);
const configOptions = (s) => (NO_CONFIG ? undefined : [
  { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: s.model, options: MODELS.map((x) => ({ value: x.modelId, name: x.name })) },
  ...(NO_EFFORT ? [] : [{ id: 'reasoning_effort', name: 'Reasoning Effort', category: 'thought_level', type: 'select', currentValue: s.effort, options: effortsOf(s.model).map((e) => ({ value: e.id, name: e.label, description: e.description })) }]),
]);
const sessions = new Map(); // id -> { model, mode }
const held = new Map();
const asked = new Map();
let askId = 9000;
let nonInteractive = false; // IDX-513: set from initialize._meta.startupHints
const REFUSED_TEXT = 'No user is available to approve this command in this non-interactive session, and it could not be checked against the permission rules, so it was not run. Continue with your best judgment: name the files explicitly and avoid command substitution, `eval`, and inline scripts.'; // real grok 1.0.70 text
const update = (sessionId, u) => send({ method: 'session/update', params: { sessionId, update: u } });
const ask = (sessionId, toolCall) => new Promise((resolve) => {
  const id = ++askId;
  asked.set(id, resolve);
  send({ id, method: 'session/request_permission', params: { sessionId, toolCall, options: [
    { optionId: 'always-allow', name: "Yes, and don't ask again for bash commands", kind: 'allow_always' }, { optionId: 'allow-once', name: 'Yes, proceed', kind: 'allow_once' }, { optionId: 'reject-once', name: 'No, and tell Grok what to do differently', kind: 'reject_once' }, { optionId: 'reject-always', name: "No, and don't ask again for this command", kind: 'reject_always' }] } });
});
const setup = (sessionId, meta) => {
  const s = sessions.get(sessionId) ?? { model: 'fake-grok-a', mode: 'default', effort: 'high' };
  if (meta && typeof meta === 'object') s.yolo = meta.yoloMode === true;
  // IDX-1272 (real run, grok 1.0.77): `[ui] permission_mode = "always-approve"` in the person's own config wins over `_meta.yoloMode: false`;
  // only the live mode switch turns it off. FAKE_GROK_CONFIG_ALWAYS_APPROVE=1 stands for that config.
  if (process.env.FAKE_GROK_CONFIG_ALWAYS_APPROVE === '1') s.yolo = true;
  sessions.set(sessionId, s);
  log({ event: 'session', sessionId, meta });
  return { sessionId, modes: { availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan' }], currentModeId: s.mode }, models: { availableModels: MODELS, currentModelId: s.model }, ...(NO_CONFIG ? {} : { configOptions: configOptions(s) }) };
};

// Replay of a scrubbed real capture: each recorded client request (or notification) is answered with the recorded lines that followed
// it, in order; a method recorded twice is answered twice. Client responses (permission answers) are not replayed.
const replayFile = process.env.FAKE_GROK_REPLAY_FILE && existsSync(process.env.FAKE_GROK_REPLAY_FILE) ? readFileSync(process.env.FAKE_GROK_REPLAY_FILE, 'utf8').trim() : '';
let replay = null;
if (replayFile) {
  const lines = readFileSync(replayFile, 'utf8').split('\n').filter(Boolean).slice(1).map((l) => JSON.parse(l));
  replay = new Map();
  let block = null;
  for (const e of lines) {
    if (e.dir === 'out') {
      if (e.msg.method === undefined) { block = null; continue; } // a client response: what follows belongs to the block before it
      block = []; replay.set(e.msg.method, [...(replay.get(e.msg.method) ?? []), block]);
    } else if (block) block.push(e.msg);
  }
}
const badPrompt = (pr) => !Array.isArray(pr) || pr.length === 0 || pr.some((b) => !b || typeof b.type !== 'string' || (b.type === 'text' && typeof b.text !== 'string') || (b.type === 'text' && MERGED_SHAPE.test(b.text)));
// IDX-1626: the person's messages are never joined with a bare `---` line (the old Esc shape): the agent refuses it.
var MERGED_SHAPE = /(^|\n)---(\n|$)/;
const blocksOf = (pr) => (pr ?? []).map((b) => (b?.type === 'text' ? { type: 'text', text: String(b.text).slice(0, 4000) } : { type: b?.type }));
// IDX-505: Grok's own prompt queue per session (real capture 24 Oct 2026: a second session/prompt mid-turn is queued, the first ends end_turn).
const pstates = new Map();
const promptState = (sid) => { if (!pstates.has(sid)) pstates.set(sid, { running: null, runningText: '', queue: [] }); return pstates.get(sid); };
const entry = (it, i) => ({ id: it.id, version: 0, kind: 'prompt', text: it.text, position: i ?? 0 });
async function handlePrompt(m, promptId) {
    const p = m.params ?? {};
  const sid = p.sessionId;
    const text = String((p.prompt ?? []).filter((b) => b?.type === 'text').at(-1)?.text ?? ''); // IDX-547/660: the user's text is the last block (Working rules come first)
    log({ event: 'prompt', blocks: blocksOf(p.prompt), text: text.slice(0, 80), model: sessions.get(sid)?.model, effort: NO_EFFORT ? null : sessions.get(sid)?.effort });
    // IDX-662: `!wake:<afterMs>:<forMs>`: this turn ends as usual, then Grok wakes itself (a timer, IDX-650) and runs a turn with no
    // prompt from IDX: updates outside any prompt, then a turn_completed notice. Shape of a wake turn over ACP is not captured; this is the guess.
    const wake = /^!wake:(\d+):(\d+)/.exec(text);
    if (wake) setTimeout(() => {
      update(sid, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'timer fired' } });
      update(sid, { sessionUpdate: 'tool_call', toolCallId: 'wake-1', title: 'status', kind: 'execute', status: 'in_progress' });
      setTimeout(() => {
        update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'still loading' } });
        send({ method: '_x.ai/session_notification', params: { sessionId: sid, update: { sessionUpdate: 'turn_completed', prompt_id: 'wake', stop_reason: 'end_turn' } } });
        log({ event: 'wake_turn' });
      }, Number(wake[2]));
    }, Number(wake[1]));
    const calls = text.startsWith('!steps') ? 9 : 1;
  const last = 130;
  const done = (stopReason, usage = true) => {
    if (text.startsWith('!lose') && LOSE_ALL) { log({ event: 'lost_all' }); return; }
    // IDX-505, shapes from the real 24 Oct 2026 capture: when a turn ends Grok lists the next queued prompt, then makes it the running one,
    // then answers the finished request; the next prompt's updates follow. A cancelled turn does not clear the queue either.
    const st = promptState(sid);
    const next = st.queue.shift();
    if (next) send({ method: '_x.ai/queue/changed', params: { sessionId: sid, entries: [next, ...st.queue].map(entry) } });
    send({ method: '_x.ai/session_notification', params: { sessionId: sid, update: { sessionUpdate: 'turn_completed', prompt_id: promptId, stop_reason: stopReason, ...(text.startsWith('!lose') && LOSE_ANSWER ? { usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120, cachedReadTokens: 0, reasoningTokens: 0, modelCalls: 1, costUsdTicks: 100000000 } } : {}) } } });
    st.running = next ? next.id : null;
    st.runningText = next ? next.text : '';
    send(next ? { method: '_x.ai/queue/changed', params: { sessionId: sid, entries: st.queue.map(entry), runningPromptId: next.id, runningText: next.text, runningKind: 'prompt' } } : { method: '_x.ai/queue/changed', params: { sessionId: sid, entries: [] } });
    send({ method: '_x.ai/session/prompt_complete', params: { sessionId: sid, promptId, stopReason, agentResult: null } });
    if (text.startsWith('!lose') && LOSE_ANSWER) { log({ event: 'lost_answer' }); return; }
    send({ id: m.id, result: { stopReason, _meta: { sessionId: sid, modelId: sessions.get(sid)?.model, ...(usage ? { inputTokens: last, outputTokens: 30 } : {}), ...(stopReason === 'cancelled' ? { cancellationCategory: 'MidTurnAbort' } : {}), ...(usage ? { usage: { inputTokens: calls * last, outputTokens: 30 * calls, totalTokens: calls * (last + 30), cachedReadTokens: 10, cacheCreationTokens: 0, reasoningTokens: 5, modelCalls: calls, ...(process.env.FAKE_GROK_NO_COST === '1' ? {} : { costUsdTicks: 100000000 * calls }) } } : {}) } } });
    if (next) setTimeout(() => void handlePrompt(next.m, next.id), 20);
  };
    // `!steps`: a many-call turn like a long tool run: the turn aggregate (`usage.inputTokens`) is far larger than the last call's prompt (`_meta.inputTokens`).
  if (text.startsWith('!slow')) {
      update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'working…' } });
      held.set(sid, (r) => { held.delete(sid); done(r, false); });
      return;
    }
    // IDX-552 IN-TURN FAULTS (apps/host/test/faults): `!exit-mid` some text, then exits 0 with the turn open · `!junk` non-protocol lines
    // in the middle of a normal turn · `!huge` one ~3 MB junk line and one ~3 MB text chunk, then a normal end · `!exit-junk` junk, then exits 0.
    if (text.startsWith('!exit-mid') || text.startsWith('!exit-junk')) {
      if (text.startsWith('!exit-junk')) process.stdout.write('panic: runtime error: index out of range\nexit status 2\n');
      else update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'partial answer before the crash' } });
      log({ event: 'fault_exit' });
      process.stdout.write('', () => process.exit(0));
      return;
    }
    if (text.startsWith('!junk')) {
      process.stdout.write('WARN deprecated flag --foo\n{not json at all\n[1,2,3]\n"just a string"\n');
      update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'answer after junk' } });
      done('end_turn');
      return;
    }
    if (text.startsWith('!huge')) {
      process.stdout.write(`${'J'.repeat(3_000_000)}\n`);
      update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `big:${'x'.repeat(3_000_000)}:end` } });
      done('end_turn');
      return;
    }
    if (text.startsWith('!fail')) { send({ id: m.id, error: { code: -32603, message: 'Internal error: 429 rate limit exceeded' } }); return; }
    if (text.startsWith('!permission')) {
      const cmd = text.slice('!permission'.length).trim() || 'echo hi';
      const tool = { 'x.ai/tool': { version: 1, name: 'run_terminal_command', kind: 'execute', namespace: 'grok_build', label: 'Run Command', read_only: false } };
      update(sid, { sessionUpdate: 'tool_call', toolCallId: 'call_p', title: 'run_terminal_command', rawInput: { command: cmd, description: 'x' }, _meta: tool });
      // IDX-660: like grok 1.0.70 in always-approve: a command its rule check can read runs without asking; one with shell
      // variables, $( ), backticks or a loop is a fail-closed ask and still sends session/request_permission.
      if (sessions.get(sid)?.yolo === true && !/[$`]|\bfor\b|\bwhile\b/.test(cmd)) {
        log({ event: 'yolo_auto', command: cmd });
        update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'call_p', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'hi' } }] });
        update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Ran it.' } });
        done('end_turn');
        return;
      }
      if (nonInteractive) {
        // IDX-513: a headless session has no one to ask, so the real grok refuses the command and tells the model; no approval request.
        log({ event: 'refused_non_interactive', command: cmd });
        update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'call_p', status: 'failed', content: [{ type: 'content', content: { type: 'text', text: `Tool \`run_terminal_command\` was not executed: ${REFUSED_TEXT}` } }] });
        update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'The command was refused.' } });
        done('end_turn');
        return;
      }
      send({ method: '_x.ai/session_notification', params: { sessionId: sid, update: { sessionUpdate: 'pending_interaction', tool_call_id: 'call_p', kind: 'permission' } } });
      const r = await ask(sid, { toolCallId: 'call_p', kind: 'execute', title: `Execute \`${cmd}\``, rawInput: { variant: 'Bash', command: cmd, description: 'x', is_background: false }, _meta: tool });
      send({ method: '_x.ai/session_notification', params: { sessionId: sid, update: { sessionUpdate: 'interaction_resolved', tool_call_id: 'call_p' } } });
      const allowed = r?.outcome?.outcome === 'selected' && !String(r.outcome.optionId).startsWith('reject');
      log({ event: 'permission_answer', allowed, optionId: r?.outcome?.optionId ?? null });
      update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'call_p', status: allowed ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: allowed ? 'hi' : 'rejected' } }] });
      update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: allowed ? 'Ran it.' : 'Not allowed.' } });
      done('end_turn');
      return;
    }
    if (text.startsWith('!story')) {
      // IDX-661: the agent talks between its steps (the shape of Rahul's 27 Oct GPU hunt); the second step holds a while so the
      // check can look at the chat mid-turn.
      const read = (id, path) => ({ toolCallId: id, title: 'read_file', rawInput: { path }, _meta: { 'x.ai/tool': { version: 1, name: 'read_file', kind: 'read', namespace: 'grok_build', label: 'Read File', read_only: true } } });
      update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'AWS has no 48 GB card free, ' } });
      update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'so I\'ll look at Daytona.' } });
      update(sid, { sessionUpdate: 'tool_call', ...read('call_s1', 'gpus.md') });
      update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'call_s1', status: 'completed', content: [], rawOutput: { lines: 3 } });
      update(sid, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'No L40S; the 5090 has 32 GB.' } });
      update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Daytona has no L40S. A 32 GB RTX 5090 fits, so I\'ll request one.' } });
      update(sid, { sessionUpdate: 'tool_call', ...read('call_s2', 'sandbox.md') });
      await new Promise((r) => setTimeout(r, Number(process.env.FAKE_GROK_STORY_HOLD_MS ?? 4000)));
      update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'call_s2', status: 'completed', content: [], rawOutput: { lines: 1 } });
      update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'The Daytona RTX 5090 is up.' } });
      done('end_turn');
      return;
    }
    if (text.startsWith('!edit')) {
      // IDX-1417: `!edit <path>` edits that file (default /tmp/fake/a.txt, which is outside a test's chat folder).
      const target = text.slice('!edit'.length).trim() || '/tmp/fake/a.txt';
      const call = { toolCallId: 'call_e', title: 'Edit', kind: 'edit', status: 'pending', rawInput: { path: target }, _meta: { 'x.ai/tool': { version: 1, name: 'search_replace', kind: 'edit', namespace: 'grok_build', label: 'Edit', read_only: false } }, content: [{ type: 'diff', path: target, oldText: 'one\n', newText: 'one\ntwo\n' }] };
      update(sid, { sessionUpdate: 'tool_call', ...call });
      const r = await ask(sid, call);
      log({ event: 'permission_answer', optionId: r?.outcome?.optionId ?? null });
      update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'call_e', status: 'completed', content: call.content });
      update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Edited.' } });
      done('end_turn');
      return;
    }
    // IDX-955: a real CLI gives every tool call a new id; a repeated id across turns reads as the same step.
    const callId = `call_${++plainCalls}`;
    update(sid, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Thinking about it. ' } });
    update(sid, { sessionUpdate: 'tool_call', toolCallId: callId, title: 'read_file', rawInput: { path: 'README.md' }, _meta: { 'x.ai/tool': { version: 1, name: 'read_file', kind: 'read', namespace: 'grok_build', label: 'Read File', read_only: true } } });
    update(sid, { sessionUpdate: 'tool_call_update', toolCallId: callId, kind: 'read', title: 'Read README.md', locations: [] });
    update(sid, { sessionUpdate: 'tool_call_update', toolCallId: callId, status: 'completed', content: [], rawOutput: { lines: 42 } });
    update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello from ' } });
    update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `fake Grok (${sessions.get(sid)?.model}).` } });
    done('end_turn');
    return;
}
let plainCalls = 0;
let lastPromptId = null;
createInterface({ input: process.stdin }).on('line', async (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.id !== undefined && !m.method) {
    // IDX-660: only an option this request offered (Cursor: never allow-always), or cancelled; anything else is a wrong shape.
    const o = m.result?.outcome; const ok = !!o && (o.outcome === 'cancelled' || (o.outcome === 'selected' && ['always-allow','allow-once','reject-once','reject-always'].includes(o.optionId)));
    if (asked.has(m.id) && !ok) { log({ event: 'bad_answer', answer: m.result }); process.stderr.write(`fake: wrong permission answer shape ${JSON.stringify(m.result)}\n`); }
    asked.get(m.id)?.(m.result); asked.delete(m.id); return;
  }
  if (replay?.get(m.method)?.length) {
    log({ event: 'replay', method: m.method });
    for (const r of replay.get(m.method).shift()) send(r.id !== undefined && r.method === undefined ? { ...r, id: m.id ?? lastPromptId } : r);
    if (m.id !== undefined && m.method === 'session/prompt') lastPromptId = m.id;
    return;
  }
  if (m.method === 'session/cancel') { if (LOSE_ALL) { log({ event: 'cancel_ignored' }); return; } const h = held.get(m.params?.sessionId); log({ event: 'cancel', held: !!h }); h?.('cancelled'); return; }
  if (m.method === '_x.ai/yolo_mode_changed') { log({ event: 'mode_changed', params: m.params }); if (process.env.FAKE_GROK_IGNORE_MODE === '1') return; for (const s of sessions.values()) if (typeof m.params?.yolo_mode === 'boolean') s.yolo = m.params.yolo_mode; return; }
  if (m.id === undefined || !m.method) return;
  const p = m.params ?? {};
  switch (m.method) {
    case 'initialize': {
      log({ event: 'initialize', meta: p._meta, caps: p.clientCapabilities });
      const hints = p._meta?.startupHints;
      if (hints !== undefined && (hints === null || typeof hints !== 'object' || Array.isArray(hints))) log({ event: 'startup_hints_ignored' });
      else nonInteractive = hints?.nonInteractive === true;
      if (nonInteractive) log({ event: 'non_interactive' });
      // A live run flips sign-in while the app runs: FAKE_GROK_AUTH_FILE holds "none" while signed out.
      const file = process.env.FAKE_GROK_AUTH_FILE;
      const none = process.env.FAKE_GROK_AUTH === 'none' || (!!file && existsSync(file) && readFileSync(file, 'utf8').trim() === 'none');
      send({ id: m.id, result: { protocolVersion: 1,
        agentCapabilities: { loadSession: true, promptCapabilities: { image: true, audio: false, embeddedContext: true }, mcpCapabilities: { http: true, sse: true }, sessionCapabilities: { list: {}, resume: {}, close: {} }, auth: {} },
        authMethods: none ? [{ id: 'grok.com', name: 'Grok', description: 'Sign in with Grok' }] : [{ id: 'cached_token', name: 'cached_token', description: 'Cached token from ~/.grok/auth.json' }, { id: 'grok.com', name: 'Grok', description: 'Sign in with Grok' }],
        _meta: { agentVersion: '0.2.99', grokShell: true, ...(none ? {} : { defaultAuthMethodId: 'cached_token' }), modelState: { currentModelId: 'fake-grok-a', availableModels: MODELS } } } });
      break;
    }
    case 'authenticate': log({ event: 'authenticate', methodId: p.methodId }); send({ id: m.id, result: {} }); break;
    case 'session/new': {
      const servers = Array.isArray(p.mcpServers) ? p.mcpServers : [];
      log({ event: 'session_new', mcp: servers.length, mcpName: servers[0]?.name ?? null });
      const id = randomUUID();
      for (const phase of ['auth', 'resolve_workspace', 'mcp_merge', 'agent_build']) send({ method: '_x.ai/session/setup', params: { method: 'session/new', phase, sessionId: phase === 'auth' ? null : id } });
      send({ method: '_x.ai/mcp/init_progress', params: { total: 0, connected: 0, sessionId: id } });
      send({ id: m.id, result: setup(id, p._meta) });
      update(id, { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'review', description: 'Review changes.', input: null }] });
      break;
    }
    case 'session/load': {
      const servers = Array.isArray(p.mcpServers) ? p.mcpServers : [];
      log({ event: 'session_load', mcp: servers.length, mcpName: servers[0]?.name ?? null });
      send({ id: m.id, result: setup(p.sessionId, p._meta) }); update(p.sessionId, { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'review', description: 'Review changes.' }] }); break;
    }
    case 'session/set_mode': { const s = sessions.get(p.sessionId); if (s) s.mode = p.modeId; log({ event: 'set_mode', modeId: p.modeId }); send({ id: m.id, result: {} }); break; }
    case 'session/set_model': {
      if (!MODELS.some((x) => x.modelId === p.modelId)) { send({ id: m.id, error: { code: -32602, message: `unknown model ${p.modelId}` } }); break; }
      const s = sessions.get(p.sessionId); if (s) s.model = p.modelId; log({ event: 'set_model', modelId: p.modelId, via: 'method' }); send({ id: m.id, result: {} }); break;
    }
    case 'session/set_config_option': {
      const s = sessions.get(p.sessionId);
      const v = p.value;
      log({ event: 'set_config_option', configId: p.configId, value: v, shape: typeof p.value });
      // Like the real grok 1.0.67: only a plain string is a SessionConfigOptionValue; the nested {value} object is refused.
      if (typeof v !== 'string') { send({ id: m.id, error: { code: -32602, message: 'Invalid params', data: 'data did not match any variant of untagged enum SessionConfigOptionValue at line 1 column 106' } }); break; }
      if (!s || NO_CONFIG || REJECT_CONFIG) { send({ id: m.id, error: { code: -32602, message: 'invalid config option' } }); break; }
      if (p.configId === 'model') {
        if (!MODELS.some((x) => x.modelId === v)) { send({ id: m.id, error: { code: -32602, message: `unknown model ${v}` } }); break; }
        s.model = v;
        log({ event: 'set_model', modelId: v, via: 'config' });
        // the model's own default effort unless the session's level is one it lists
        if (!effortsOf(v).some((e) => e.id === s.effort)) s.effort = effortsOf(v).find((e) => e.default)?.id ?? s.effort;
      } else if (p.configId === 'reasoning_effort') {
        // Dropped with a warning when the model does not advertise supportsReasoningEffort or the level (the real answer still lists the options).
        if (effortsOf(s.model).some((e) => e.id === v)) s.effort = v; else log({ event: 'effort_dropped', value: v, model: s.model });
        if (effortsOf(s.model).some((e) => e.id === v)) log({ event: 'effort', value: s.effort, model: s.model });
      } else { send({ id: m.id, error: { code: -32602, message: `unknown config option ${p.configId}` } }); break; }
      send({ id: m.id, result: { configOptions: configOptions(s) } });
      update(p.sessionId, { sessionUpdate: 'config_option_update', configOptions: configOptions(s) });
      break;
    }
    case 'session/prompt': {
      // IDX-505: Grok QUEUES a second prompt sent mid-turn and runs it after the first (it does not abort it): `_x.ai/queue/changed` lists it.
      if (badPrompt(p.prompt)) { log({ event: 'prompt_rejected' }); send({ id: m.id, error: { code: -32602, message: 'Invalid params: prompt must be an array of content blocks' } }); break; } // IDX-547: refused, as the real agent does
      const sid = p.sessionId;
      const text = String((p.prompt ?? []).filter((b) => b?.type === 'text').at(-1)?.text ?? ''); // IDX-547/660: the user's text is the last block (Working rules come first)
      const st = promptState(sid);
      const item = { id: randomUUID(), m, text };
      if (st.running) { st.queue.push(item); log({ event: 'queued', text: text.slice(0, 80), ahead: st.queue.length - 1 }); send({ method: '_x.ai/queue/changed', params: { sessionId: sid, entries: st.queue.map(entry), runningPromptId: st.running, runningText: st.runningText, runningKind: 'prompt' } }); break; }
      st.running = item.id; st.runningText = text;
      // IDX-1272: like grok 1.0.77, the session list (with this session's always-approve flag) goes out as a prompt starts.
      send({ method: '_x.ai/sessions/changed', params: { upserted: [{ sessionId: sid, yolo: sessions.get(sid)?.yolo === true, activity: 'working' }], removed: [] } });
      send({ method: '_x.ai/queue/changed', params: { sessionId: sid, entries: [entry(item, 0)] } });
      send({ method: '_x.ai/queue/changed', params: { sessionId: sid, entries: [], runningPromptId: item.id, runningText: text, runningKind: 'prompt' } });
      void handlePrompt(m, item.id);
      break;
    }
    default: send({ id: m.id, error: { code: -32601, message: `unknown method ${m.method}` } });
  }
});
process.stdin.on('end', () => process.exit(0));
