#!/usr/bin/env node
// A fake `claude` for the sub-agents live check (IDX-704). Speaks the Agent SDK's stream-json protocol well enough for IDX's real Claude
// driver (initialize, replayed user message, tool call, result); never signs in, never calls a model.
//  - `!agent <name> <steps> <exit>`: an Agent call that launches a BACKGROUND sub-agent (the SDK's own events: task_started with
//    task_type local_agent + subagent_type, task_progress with a summary line each second, then task_notification completed|failed).
//    The turn ends at once with the launch acknowledgement, like the real tool; the sub-agent goes on by itself.
//  - `!bgjob <exit> <steps>`: a background shell job (task_started local_bash, then task_notification) for the board's job rows.
// Every event is appended to $FAKE_CLAUDE_LOG.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, openSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const argv = process.argv.slice(2);
if (argv.includes('--version')) { process.stdout.write('2.1.295 (Claude Code)\n'); process.exit(0); }
if (argv[0] === 'auth') { process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'fake@example.invalid' }) + '\n'); process.exit(0); }
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const sessionId = flag('--resume') ?? flag('--session-id') ?? randomUUID();
const MODEL = flag('--model') ?? 'fake-large';
const cwd = process.cwd();
const log = (o) => { if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ t: Date.now(), pid: process.pid, sessionId, ...o }) + '\n'); };
const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const state = (s) => { if (process.env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS) send({ type: 'system', subtype: 'session_state_changed', state: s, session_id: sessionId, uuid: randomUUID() }); };
const tasksDir = join(realpathSync(tmpdir()), `idx-fake-claude-${process.pid}`, 'tasks');
mkdirSync(tasksDir, { recursive: true });
let inited = false;
let n = 0;
const text = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b?.type === 'text' ? b.text : '')).join('') : '');
/** The progress writer both kinds of job run: `steps` lines half a second apart, then exit `code`. */
const writer = (steps, code) => `let i=0;const t=setInterval(()=>{i++;console.log('step '+i+'/${steps}, '+Math.round(i*100/${steps})+'%, ETA '+(${steps}-i)+'s');if(i>=${steps}){clearInterval(t);process.exit(${code});}},500);`;

createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.type === 'control_request') {
    const sub = m.request?.subtype;
    const response = sub === 'initialize'
      ? { commands: [], agents: [], output_style: 'default', available_output_styles: ['default'], models: [{ value: 'default', displayName: 'Default', description: 'Fake' }], account: { email: 'fake@example.invalid', subscriptionType: 'max' } }
      : {};
    if (sub === 'stop_task') log({ event: 'stop_task', taskId: m.request.task_id });
    send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
    return;
  }
  if (m.type !== 'user') return;
  if (!inited) {
    inited = true;
    send({ type: 'system', subtype: 'init', session_id: sessionId, model: MODEL, permissionMode: 'default', claude_code_version: '2.1.295', slash_commands: [], tools: [], mcp_servers: [], cwd, apiKeySource: 'none', output_style: 'default', uuid: randomUUID() });
  }
  state('running');
  send({ type: 'user', message: m.message, parent_tool_use_id: null, session_id: sessionId, uuid: m.uuid ?? randomUUID(), isReplay: true });
  const prompt = String(text(m.message?.content)).replace(/^(?:<system-reminder>[\s\S]*?<\/system-reminder>\s*)+/, '') /* IDX-662: hidden context ahead of the message */;
  const toolCall = (id, input, output) => {
    send({ type: 'assistant', message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: MODEL, content: [{ type: 'tool_use', id, name: 'Bash', input }], stop_reason: 'tool_use', usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
    send({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: output }] }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
  };
  const finish = (reply) => {
    send({ type: 'assistant', message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: MODEL, content: [{ type: 'text', text: reply }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
    send({ type: 'result', subtype: 'success', is_error: false, duration_ms: 5, duration_api_ms: 5, num_turns: 1, result: reply, session_id: sessionId, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, modelUsage: {}, permission_denials: [], uuid: randomUUID() });
    state('idle');
  };
  const ag = /^!agent\s+(\S+)\s+(\d+)\s+(\d+)/.exec(prompt);
  if (ag) {
    const name = ag[1]; const steps = Number(ag[2]); const code = Number(ag[3]);
    const taskId = `ag${++n}${randomUUID().slice(0, 6)}`; const toolId = `toolu_${taskId}`;
    const description = `Check the ${name} area`;
    send({ type: 'assistant', message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: MODEL, content: [{ type: 'tool_use', id: toolId, name: 'Agent', input: { subagent_type: name, description, prompt: `Look at ${name}`, run_in_background: true } }], stop_reason: 'tool_use', usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
    send({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, content: `Async agent launched successfully. agentId: ${taskId}` }] }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
    send({ type: 'system', subtype: 'task_started', task_id: taskId, tool_use_id: toolId, description, task_type: 'local_agent', subagent_type: name, is_backgrounded: true, uuid: randomUUID(), session_id: sessionId });
    log({ event: 'agent', taskId, name, steps, code });
    let i = 0;
    const t = setInterval(() => {
      i++;
      if (i < steps) {
        send({ type: 'system', subtype: 'task_progress', task_id: taskId, tool_use_id: toolId, description, summary: `${name}: step ${i} of ${steps}`, last_tool_name: 'Read', usage: { total_tokens: 100 * i, tool_uses: i, duration_ms: i * 1000 }, uuid: randomUUID(), session_id: sessionId });
        return;
      }
      clearInterval(t);
      send({ type: 'system', subtype: 'task_notification', task_id: taskId, tool_use_id: toolId, status: code === 0 ? 'completed' : 'failed', summary: code === 0 ? `${name} finished: nothing to fix` : `${name} stopped: could not read the folder`, usage: { total_tokens: 100 * i, tool_uses: i, duration_ms: i * 1000 }, uuid: randomUUID(), session_id: sessionId });
      log({ event: 'agent-end', taskId, code });
    }, 1000);
    finish(`started the ${name} sub-agent in the background`);
    return;
  }
  const bg = /^!bgjob\s+(\d+)\s+(\d+)/.exec(prompt);
  if (bg) {
    const code = Number(bg[1]); const steps = Number(bg[2]);
    const taskId = `bg${++n}${randomUUID().slice(0, 6)}`; const toolId = `toolu_${taskId}`;
    const out = join(tasksDir, `${taskId}.output`);
    writeFileSync(out, '');
    const command = `cd ${cwd} && python3 ${cwd}/pull2.py --all`;
    toolCall(toolId, { command, run_in_background: true }, `Command running in background with ID: ${taskId}. Output is being written to: ${out}`);
    send({ type: 'system', subtype: 'task_started', task_id: taskId, tool_use_id: toolId, description: command, task_type: 'local_bash', is_backgrounded: true, uuid: randomUUID(), session_id: sessionId });
    const fd = openSync(out, 'a');
    const child = spawn(process.execPath, ['-e', writer(steps, code)], { stdio: ['ignore', fd, fd] });
    child.on('exit', (c) => {
      send({ type: 'system', subtype: 'task_notification', task_id: taskId, tool_use_id: toolId, status: c === 0 ? 'completed' : 'failed', output_file: out, summary: c === 0 ? 'pull2.py finished' : `pull2.py exited with code ${c}`, uuid: randomUUID(), session_id: sessionId });
    });
    finish('started the pull in the background');
    return;
  }
  finish(`fake reply to: ${prompt.slice(0, 60)}`);
}).on('close', () => { log({ event: 'eof' }); process.exit(0); });
process.on('SIGTERM', () => { log({ event: 'sigterm' }); process.exit(143); });
