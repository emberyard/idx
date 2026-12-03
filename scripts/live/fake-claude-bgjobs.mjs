#!/usr/bin/env node
// A fake `claude` for the background-jobs live check (IDX-398 / IDX-399 / IDX-403). Speaks the Agent SDK's stream-json protocol well
// enough for IDX's real Claude driver (initialize, replayed user message, tool call, result); never signs in, never calls a model.
//  - `!bgjobwork <exit> <steps>`: the same job, but the turn keeps working until it ends (IDX-1627: the agent reads the result, nothing needs the person).
//  - `!bgjob <exit> <steps>`: a Bash call with run_in_background (the SDK's own task: task_started, then task_notification when it ends).
//    A real child process writes "step i/N, P%, ETA Ns" lines to the SDK-style output file, then exits with <exit>.
//  - `!detach <steps>`: a Bash call `cd <cwd> && nohup node upload.mjs > upload.log 2>&1 & echo $!` that the fake really runs detached
//    (its own process group) and answers with the pid only, like the real tool. No task events at all: that is the point.
// Every event is appended to $FAKE_CLAUDE_LOG.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, openSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
// idx-fake-lifeline v1 (ticket 1377; canonical text: scripts/live/fake-lifeline.mjs, kept identical by packages/protocol/test/fake-lifeline.test.ts).
// This fake ends itself when its parent goes away or after IDX_FAKE_MAX_LIFE_MS (default 30 min); IDX_KEEPALIVE is the `node -e` source for a child that does the same.
const IDX_KEEPALIVE = "/*idx-fake-keepalive*/const idxP=process.ppid;setInterval(()=>{if(process.ppid!==idxP||(process.ppid===1&&process.platform==='darwin'))process.exit(0)},2000);setTimeout(()=>process.exit(0),Number(process.env.IDX_FAKE_MAX_LIFE_MS)||1800000)";
{ const p = process.ppid; setInterval(() => { if (process.ppid !== p || (process.ppid === 1 && process.platform === 'darwin')) process.exit(0); }, 2000).unref(); setTimeout(() => process.exit(0), Number(process.env.IDX_FAKE_MAX_LIFE_MS) || 1800000).unref(); }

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
  const bg = /^!bgjob(work)?\s+(\d+)\s+(\d+)/.exec(prompt); // `!bgjobwork`: the turn keeps working until the job ends (the agent is there to read the result)
  if (bg) {
    const code = Number(bg[2]); const steps = Number(bg[3]); const holdTurn = bg[1] === 'work';
    const taskId = `bg${++n}${randomUUID().slice(0, 6)}`; const toolId = `toolu_${taskId}`;
    const out = join(tasksDir, `${taskId}.output`);
    writeFileSync(out, '');
    const command = `cd ${cwd} && python3 ${cwd}/pull2.py --all`;
    toolCall(toolId, { command, run_in_background: true }, `Command running in background with ID: ${taskId}. Output is being written to: ${out}`);
    send({ type: 'system', subtype: 'task_started', task_id: taskId, tool_use_id: toolId, description: command, task_type: 'local_bash', is_backgrounded: true, uuid: randomUUID(), session_id: sessionId });
    const fd = openSync(out, 'a');
    const child = spawn(process.execPath, ['-e', writer(steps, code)], { stdio: ['ignore', fd, fd] });
    log({ event: 'bgjob', taskId, childPid: child.pid, out, code });
    child.on('exit', (c) => {
      send({ type: 'system', subtype: 'task_notification', task_id: taskId, tool_use_id: toolId, status: c === 0 ? 'completed' : 'failed', output_file: out, summary: c === 0 ? 'pull2.py finished' : `pull2.py exited with code ${c}`, uuid: randomUUID(), session_id: sessionId });
      log({ event: 'bgjob-exit', taskId, code: c });
      if (holdTurn) finish('the pull ended; I read its result');
    });
    if (!holdTurn) finish('started the pull in the background');
    return;
  }
  const det = /^!detach\s+(\d+)/.exec(prompt);
  if (det) {
    const steps = Number(det[1]);
    const toolId = `toolu_det${++n}${randomUUID().slice(0, 6)}`;
    writeFileSync(join(cwd, 'upload.mjs'), writer(steps, 0));
    const fd = openSync(join(cwd, 'upload.log'), 'a');
    const child = spawn(process.execPath, [join(cwd, 'upload.mjs')], { cwd, detached: true, stdio: ['ignore', fd, fd] });
    child.unref();
    log({ event: 'detach', childPid: child.pid });
    toolCall(toolId, { command: `cd ${cwd} && nohup node upload.mjs > upload.log 2>&1 & echo $!`, description: 'Start the upload in the background' }, `${child.pid}`);
    finish('upload started');
    return;
  }
  // IDX-758: `!cpu` starts two detached jobs: one that burns a core, one that only waits. No output, so silence is the same; processor use is not.
  if (/^!cpu\b/.test(prompt)) {
    const spinFile = join(cwd, 'cpu-spin.mjs');
    const sleepFile = join(cwd, 'cpu-sleep.mjs');
    writeFileSync(spinFile, 'const end = Date.now() + (Number(process.env.IDX_FAKE_MAX_LIFE_MS) || 1800000); while (Date.now() < end) {} // ticket 1377: capped\n');
    writeFileSync(sleepFile, 'setInterval(() => {}, 60000); setTimeout(() => process.exit(0), Number(process.env.IDX_FAKE_MAX_LIFE_MS) || 1800000); // ticket 1377: capped\n');
    const start = (file, logName) => {
      const fd = openSync(join(cwd, logName), 'a');
      const child = spawn(process.execPath, [file], { cwd, detached: true, stdio: ['ignore', fd, fd] });
      child.unref();
      return child.pid;
    };
    const spinPid = start(spinFile, 'cpu-spin.log');
    const sleepPid = start(sleepFile, 'cpu-sleep.log');
    toolCall(`toolu_spin${++n}`, { command: `cd ${cwd} && nohup node cpu-spin.mjs > cpu-spin.log 2>&1 & echo $!`, description: 'Spin the processor' }, `${spinPid}`);
    toolCall(`toolu_sleep${n}`, { command: `cd ${cwd} && nohup node cpu-sleep.mjs > cpu-sleep.log 2>&1 & echo $!`, description: 'Wait quietly' }, `${sleepPid}`);
    log({ event: 'cpu', spinPid, sleepPid });
    finish('cpu jobs started');
    return;
  }
  // IDX-735: `!devserver`: a dev server the chat started (a real node http server in the project folder, still the chat's child).
  if (/^!devserver\b/.test(prompt)) {
    const toolId = `toolu_dev${++n}${randomUUID().slice(0, 6)}`;
    writeFileSync(join(cwd, 'devserver.mjs'), `import { createServer } from 'node:http';import { writeFileSync } from 'node:fs';const s=createServer((q,r)=>{r.setHeader('content-type','text/html');r.end('<!doctype html><title>Dev app</title><h1>dev</h1>');});s.listen(0,'127.0.0.1',()=>writeFileSync('devserver.port',String(s.address().port)));setTimeout(()=>process.exit(0),Number(process.env.IDX_FAKE_MAX_LIFE_MS)||1800000);`);
    const child = spawn(process.execPath, [join(cwd, 'devserver.mjs')], { cwd, detached: true, stdio: 'ignore' });
    child.unref();
    log({ event: 'devserver', childPid: child.pid });
    toolCall(toolId, { command: `cd ${cwd} && node devserver.mjs &`, description: 'Start the dev server' }, `${child.pid}`);
    finish('dev server started');
    return;
  }
  finish(`fake reply to: ${prompt.slice(0, 60)}`);
}).on('close', () => { log({ event: 'eof' }); process.exit(0); });
process.on('SIGTERM', () => { log({ event: 'sigterm' }); process.exit(143); });
