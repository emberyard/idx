#!/usr/bin/env node
// A fake `claude` for the lifecycle check (IDX-157/158): speaks the Agent SDK's stream-json protocol (initialize,
// user messages with replay, assistant reply, result) well enough for IDX's real Claude driver, never signs in, never
// calls a model. It mimics what matters for process lifecycle:
//  - memory: holds FAKE_CLI_MB (default 60) MB of touched memory, so RSS looks like a real CLI's share;
//  - a grandchild: starts one child `node` (like an MCP server) that exits when its group is killed (or by itself once this fake is gone, ticket 1377);
//  - a transcript in $CLAUDE_CONFIG_DIR|$HOME/.claude/projects (the format the Agent SDK reads), keyed by session id.
// Every start is appended to $FAKE_CLAUDE_LOG (args, pid, session id, resume or new). A prompt starting with `!hold` never finishes its turn (a working chat).
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
// idx-fake-lifeline v1 (ticket 1377; canonical text: scripts/live/fake-lifeline.mjs, kept identical by packages/protocol/test/fake-lifeline.test.ts).
// This fake ends itself when its parent goes away or after IDX_FAKE_MAX_LIFE_MS (default 30 min); IDX_KEEPALIVE is the `node -e` source for a child that does the same.
const IDX_KEEPALIVE = "/*idx-fake-keepalive*/const idxP=process.ppid;setInterval(()=>{if(process.ppid!==idxP||(process.ppid===1&&process.platform==='darwin'))process.exit(0)},2000);setTimeout(()=>process.exit(0),Number(process.env.IDX_FAKE_MAX_LIFE_MS)||1800000)";
{ const p = process.ppid; setInterval(() => { if (process.ppid !== p || (process.ppid === 1 && process.platform === 'darwin')) process.exit(0); }, 2000).unref(); setTimeout(() => process.exit(0), Number(process.env.IDX_FAKE_MAX_LIFE_MS) || 1800000).unref(); }

const argv = process.argv.slice(2);
if (argv.includes('--version')) { process.stdout.write('2.1.295 (Claude Code)\n'); process.exit(0); }
if (argv[0] === 'auth') { process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'fake@example.invalid' }) + '\n'); process.exit(0); }

// IDX-551 START FAULTS (`FAKE_CLAUDE_START=<mode>` or `FAKE_CLAUDE_START_FILE=<file holding a mode>`, read at each spawn; `--version` and `auth` still answer):
//   hang = stays up and says nothing · garbage = prints non-JSON lines, then stays up · silent = exits 0 at once, printing nothing · garbage-exit = non-JSON lines, then exit 0.
{
  const f = process.env.FAKE_CLAUDE_START_FILE;
  const mode = (f && existsSync(f) ? readFileSync(f, 'utf8').trim() : '') || process.env.FAKE_CLAUDE_START || '';
  if (mode) appendFileSync(process.env.FAKE_CLAUDE_LOG || '/dev/null', JSON.stringify({ t: Date.now(), pid: process.pid, event: 'start_fault', mode }) + '\n');
  if (mode === 'silent') process.exit(0);
  if (mode === 'garbage' || mode === 'garbage-exit') {
    process.stdout.write('Claude Code v9.9 (fake) starting...\nERROR: cannot read your config, using defaults\n');
    if (mode === 'garbage-exit') process.exit(0);
  }
  if (mode === 'hang' || mode === 'garbage') { process.on('SIGTERM', () => process.exit(143)); setInterval(() => undefined, 1 << 30); await new Promise(() => undefined); } // a live process that never speaks
}

const flag = (name) => {
  const eq = argv.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const resume = flag('--resume');
const MODEL = flag('--model') ?? 'fake-large'; // ticket 166: answers as the model it was started with
const sessionId = resume ?? flag('--session-id') ?? randomUUID();
const cwd = process.cwd();
const log = (o) => { if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ t: Date.now(), pid: process.pid, ...o }) + '\n'); };
const ballast = Buffer.alloc(Number(process.env.FAKE_CLI_MB ?? 60) * 1024 * 1024, 1);
const helper = spawn(process.execPath, ['-e', IDX_KEEPALIVE], { stdio: 'ignore' });
log({ event: 'start', sessionId, mode: resume ? 'resume' : 'new', helperPid: helper.pid, cwd, args: argv.filter((a) => !a.startsWith('--settings')) });

const projDir = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
let parent = null;
const writeTurn = (userUuid, prompt, msgId, reply) => {
  mkdirSync(projDir, { recursive: true });
  const ts = new Date().toISOString();
  const base = { sessionId, cwd, timestamp: ts, isSidechain: false, userType: 'external', version: '2.1.295' };
  const u = { ...base, type: 'user', uuid: userUuid, parentUuid: parent, message: { role: 'user', content: prompt } };
  const a = { ...base, type: 'assistant', uuid: randomUUID(), parentUuid: userUuid, message: { id: msgId, type: 'message', role: 'assistant', model: 'fake', content: [{ type: 'text', text: reply }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } };
  parent = a.uuid;
  appendFileSync(join(projDir, `${sessionId}.jsonl`), JSON.stringify(u) + '\n' + JSON.stringify(a) + '\n');
};

const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const state = (s) => { if (process.env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS) send({ type: 'system', subtype: 'session_state_changed', state: s, session_id: sessionId, uuid: randomUUID() }); };
const models = [{ value: 'default', displayName: 'Default', description: 'Fake default' }, { value: 'fake-large', displayName: 'Fake Large', description: 'Fake' }];
let inited = false;
const text = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((b) => (b?.type === 'text' ? b.text : '')).join('') : '');

createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.type === 'control_request') {
    const sub = m.request?.subtype;
    log({ event: 'control', subtype: sub, model: m.request?.model, mode: m.request?.mode, ...(sub === 'initialize' ? { appendSystemPrompt: m.request?.appendSystemPrompt } : {}) }); // ticket 166: what IDX asked for
    const response = sub === 'initialize'
      ? { commands: [], agents: [], output_style: 'default', available_output_styles: ['default'], models, account: { email: 'fake@example.invalid', subscriptionType: 'max' } }
      : {};
    send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
    return;
  }
  if (m.type !== 'user') return;
  if (!inited) {
    inited = true;
    send({ type: 'system', subtype: 'init', session_id: sessionId, model: MODEL, permissionMode: 'default', claude_code_version: '2.1.295', slash_commands: [], tools: [], mcp_servers: [], cwd, apiKeySource: 'none', output_style: 'default', uuid: randomUUID() });
  }
  state('running');
  const uuid = m.uuid ?? randomUUID();
  send({ type: 'user', message: m.message, parent_tool_use_id: null, session_id: sessionId, uuid, isReplay: true });
  const raw = text(m.message?.content);
  // IDX-662: hidden context (measured figures, shell runs) arrives as whole <system-reminder> blocks AHEAD of the typed text; anything else is refused.
  const opens = (raw.match(/<system-reminder>/g) ?? []).length;
  const closes = (raw.match(/<\/system-reminder>/g) ?? []).length;
  if (opens !== closes || (opens > 0 && !raw.startsWith('<system-reminder>'))) {
    log({ event: 'prompt_rejected', sessionId, prompt: raw.slice(0, 80) });
    send({ type: 'result', subtype: 'error_during_execution', is_error: true, duration_ms: 1, duration_api_ms: 0, num_turns: 0, errors: ['fake: hidden context in the wrong place'], session_id: sessionId, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 }, modelUsage: {}, permission_denials: [], uuid: randomUUID() });
    state('idle');
    return;
  }
  const measured = /measured \(its own clock[^\n]*/.exec(raw)?.[0];
  const prompt = raw.replace(/^(?:<system-reminder>[\s\S]*?<\/system-reminder>\s*)+/, '');
  // `!hold` (ticket 232): the turn never finishes: the chat stays working until its process is stopped (live checks of Stop chat and closing).
  if (prompt.startsWith('!hold')) { log({ event: 'hold', sessionId, prompt: prompt.slice(0, 80) }); return; }
  // `LONGCODE n` (ticket 253): the answer is a fenced code block of n lines, for the long-code fold live check.
  const long = /^LONGCODE (\d+)/.exec(prompt);
  const reply = long ? `Here is the code:\n\n\`\`\`ts\n${Array.from({ length: Number(long[1]) }, (_, i) => `const line${i + 1} = ${i + 1};`).join('\n')}\n\`\`\`` : `fake reply to: ${prompt.slice(0, 60)}`;
  const msgId = `msg_${randomUUID()}`;
  writeTurn(uuid, prompt, msgId, reply);
  send({ type: 'assistant', message: { id: msgId, type: 'message', role: 'assistant', model: MODEL, content: [{ type: 'text', text: reply }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
  send({ type: 'result', subtype: 'success', is_error: false, duration_ms: 5, duration_api_ms: 5, num_turns: 1, result: reply, session_id: sessionId, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, modelUsage: {}, permission_denials: [], uuid: randomUUID() });
  state('idle');
  log({ event: 'turn', sessionId, prompt: prompt.slice(0, 80), model: MODEL, ...(measured ? { measured } : {}) });
}).on('close', () => { log({ event: 'eof', sessionId }); process.exit(0); });
process.on('SIGTERM', () => { log({ event: 'sigterm', sessionId }); process.exit(143); });
void ballast;
