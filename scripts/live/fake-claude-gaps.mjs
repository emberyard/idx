#!/usr/bin/env node
// A fake `claude` for the Claude-support-gaps live check (IDX-198/234/201/202/200/243): the lifecycle fake (IDX-157/158) plus
// scripted features keyed by the prompt (`!usage`, ...). Based on fake-claude-sdk.mjs: speaks the Agent SDK's stream-json protocol (initialize,
// user messages with replay, assistant reply, result) well enough for IDX's real Claude driver, never signs in, never
// calls a model. It mimics what matters for process lifecycle:
//  - memory: holds FAKE_CLI_MB (default 60) MB of touched memory, so RSS looks like a real CLI's share;
//  - a grandchild: starts one child `node` (like an MCP server) that exits when its group is killed (or by itself once this fake is gone, ticket 1377);
//  - a transcript in $CLAUDE_CONFIG_DIR|$HOME/.claude/projects (the format the Agent SDK reads), keyed by session id.
// Every start is appended to $FAKE_CLAUDE_LOG (args, pid, session id, resume or new). A prompt starting with `!hold` never finishes its turn (a working chat).
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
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
log({ event: 'start', sessionId, pid: process.pid, mode: resume ? 'resume' : 'new', helperPid: helper.pid, args: argv.filter((a) => !a.startsWith('--settings')) });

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

let suggestOn = false; // IDX-401: did the host ask for prompt suggestions at initialize
const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const state = (s) => { if (process.env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS) send({ type: 'system', subtype: 'session_state_changed', state: s, session_id: sessionId, uuid: randomUUID() }); };
// ticket 202: the default row supports effort (low..max minus xhigh) and fast mode, as the SDK's ModelInfo says.
const models = [{ value: 'default', displayName: 'Default', description: 'Fake default', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'max'], supportsFastMode: true }, { value: 'fake-large', displayName: 'Fake Large', description: 'Fake' }];
// ticket 201: three scripted MCP servers; `mcp_status` / `mcp_reconnect` / `mcp_toggle` control requests change them (sdk.d.ts
// SDKControlMcpStatusRequest / ReconnectRequest / ToggleRequest; the status answer is `{ mcpServers: McpServerStatus[] }`).
const mcpServers = [
  { name: 'github', status: 'connected', scope: 'user', serverInfo: { name: 'github', version: '1.2.0' }, tools: [{ name: 'create_issue' }, { name: 'list_prs' }] },
  { name: 'figma', status: 'failed', scope: 'user', error: 'spawn figma ENOENT' },
  { name: 'linear', status: 'needs-auth', scope: 'project' },
  { name: 'broken', status: 'failed', scope: 'user', error: 'still down' },
];
/** ticket 200: a foreground task the turn waits on; resolves the turn when it is moved to the background. */
let fgTask = null;
let inited = false;
/** control_requests we sent the host and wait on (request_id -> continuation). */
const waiting = new Map();
const text = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((b) => (b?.type === 'text' ? b.text : '')).join('') : '');

createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.type === 'control_request') {
    const sub = m.request?.subtype;
    log({ event: 'control', subtype: sub, model: m.request?.model, mode: m.request?.mode }); // ticket 166: what IDX asked for
    if (sub === 'apply_flag_settings') { log({ event: 'apply_flag_settings', sessionId, settings: m.request.settings }); send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } }); return; }
    if (sub === 'background_tasks') {
      log({ event: 'background_tasks', sessionId, toolUseId: m.request.tool_use_id });
      const moved = !m.request.tool_use_id || m.request.tool_use_id === 'toolu_bg1';
      send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: moved } });
      if (moved && fgTask) {
        send({ type: 'system', subtype: 'task_updated', task_id: 'bg1', patch: { is_backgrounded: true }, uuid: randomUUID(), session_id: sessionId });
        send({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'bg1', task_type: 'local_bash', description: 'sleep 600' }], uuid: randomUUID(), session_id: sessionId });
        const done = fgTask; fgTask = null; done();
      }
      return;
    }
    if (sub === 'mcp_status') { send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { mcpServers } } }); return; }
    if (sub === 'mcp_reconnect' || sub === 'mcp_toggle') {
      const s = mcpServers.find((x) => x.name === m.request.serverName);
      log({ event: sub, sessionId, name: m.request.serverName, enabled: m.request.enabled });
      if (!s || (sub === 'mcp_reconnect' && s.name === 'broken')) { send({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: `Failed to reconnect ${m.request.serverName}: still down` } }); return; }
      if (sub === 'mcp_reconnect') { s.status = 'connected'; delete s.error; } else s.status = m.request.enabled ? 'connected' : 'disabled';
      send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
      return;
    }
    if (sub === 'initialize') { suggestOn = m.request.promptSuggestions === true; log({ event: 'initialize', sessionId, promptSuggestions: suggestOn }); }
    const response = sub === 'initialize'
      ? { commands: [], agents: [], output_style: 'default', available_output_styles: ['default', 'Explanatory'], models, account: { email: 'fake@example.invalid', subscriptionType: 'max' } }
      : {};
    send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
    return;
  }
  if (m.type === 'control_response') { const w = waiting.get(m.response?.request_id); if (w) { waiting.delete(m.response.request_id); w(m.response?.response ?? null); } return; }
  if (m.type !== 'user') return;
  if (!inited) {
    inited = true;
    send({ type: 'system', subtype: 'init', session_id: sessionId, model: MODEL, permissionMode: 'default', claude_code_version: '2.1.295', slash_commands: [], tools: [], mcp_servers: [], cwd, apiKeySource: 'none', output_style: 'default', uuid: randomUUID() });
  }
  state('running');
  const uuid = m.uuid ?? randomUUID();
  send({ type: 'user', message: m.message, parent_tool_use_id: null, session_id: sessionId, uuid, isReplay: true });
  const prompt = String(text(m.message?.content)).replace(/^(?:<system-reminder>[\s\S]*?<\/system-reminder>\s*)+/, '') /* IDX-662: hidden context ahead of the message */;
  // `!hold` (ticket 232): the turn never finishes: the chat stays working until its process is stopped (live checks of Stop chat and closing).
  if (prompt.startsWith('!hold')) { log({ event: 'hold', sessionId, prompt: prompt.slice(0, 80) }); return; }
  // IDX-198: `!usage` / `!usage:reached` / `!usage:warn` first reports plan usage exactly as the CLI does (rate_limit_event).
  const usageKind = /^!usage(?::(\w+))?/.exec(prompt)?.[1];
  if (prompt.startsWith('!usage')) {
    const resetsAt = Math.floor(Date.now() / 1000) + 3 * 3600;
    const reached = usageKind === 'reached';
    const five = reached ? 1 : 0.86;
    send({ type: 'rate_limit_event', rate_limit_info: { status: reached ? 'rejected' : 'allowed_warning', rateLimitType: 'five_hour', utilization: five, resetsAt,
      unifiedWindows: { five_hour: { utilization: five, resetsAt }, seven_day: { utilization: 0.4, resetsAt: resetsAt + 4 * 86400 } } }, uuid: randomUUID(), session_id: sessionId });
  }
  // ticket 364: `!rl {json}` sends that rate_limit_info exactly (a `resetsAt` under 1e8 is seconds from now; "-n" = in the past). A
  // rejected one ends the turn the way the CLI does: with its own limit message, not a normal answer.
  const rl = /^!rl\s+(\{.*\})/s.exec(prompt)?.[1];
  let limitReply = null;
  if (rl) {
    const info = JSON.parse(rl);
    const now = Math.floor(Date.now() / 1000);
    const fix = (o) => { for (const k of Object.keys(o)) { if (k === 'resetsAt' && Math.abs(o[k]) < 1e8) o[k] = now + o[k]; else if (o[k] && typeof o[k] === 'object') fix(o[k]); } };
    fix(info);
    send({ type: 'rate_limit_event', rate_limit_info: info, uuid: randomUUID(), session_id: sessionId });
    // IDX-1348: only a rejection that stops the turn gets the CLI's limit sentence. When extra usage covers it the CLI keeps answering
    // (since IDX-1286 #1262 the host reads that sentence as a limit by itself, so saying it here would fake a real stop).
    const covered = info.isUsingOverage === true || info.overageInUse === true || info.overageStatus === 'allowed' || info.overageStatus === 'allowed_warning';
    if (info.status === 'rejected' && !covered) limitReply = "You've hit your limit · resets 3pm";
  }
  if (prompt.startsWith('!usage:reached')) limitReply = "You've hit your limit · resets 3pm";
  // IDX-626: `!cache:5m` / `!cache:1h` / `!cache:nosplit` end the turn with cache tokens in the result usage; the first two carry the CLI's
  // `cache_creation` split (what a real 2.1.295 result has), `nosplit` carries the totals only (no lifetime reported).
  const cacheKind = /^!cache:(\w+)/.exec(prompt)?.[1];
  const cacheUsage = cacheKind ? { cache_read_input_tokens: 4000, cache_creation_input_tokens: 200, ...(cacheKind === 'nosplit' ? {} : { cache_creation: { ephemeral_5m_input_tokens: cacheKind === '5m' ? 200 : 0, ephemeral_1h_input_tokens: cacheKind === '1h' ? 200 : 0 } }) } : null;
  const finish = (replyText) => {
    const reply = limitReply ?? replyText;
    const msgId = `msg_${randomUUID()}`;
    writeTurn(uuid, prompt, msgId, reply);
    send({ type: 'assistant', message: { id: msgId, type: 'message', role: 'assistant', model: MODEL, content: [{ type: 'text', text: reply }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
    send({ type: 'result', subtype: 'success', is_error: false, duration_ms: 5, duration_api_ms: 5, num_turns: 1, result: reply, session_id: sessionId, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...(cacheUsage ?? {}) }, modelUsage: {}, permission_denials: [], uuid: randomUUID() });
    state('idle');
    log({ event: 'turn', sessionId, prompt: prompt.slice(0, 80), model: MODEL });
  };
  // IDX-234: `!elicit` / `!elicit:url` makes the CLI ask the host for input (control_request subtype `elicitation`, sdk.d.ts
  // SDKControlElicitationRequest) and finish the turn only when the host's control_response arrives; the answer is logged.
  // ticket 243: `!todo` makes the agent keep a checklist with the task tools (sdk-tools.d.ts inputs; results carry tool_use_result
  // shaped like TaskCreateOutput / TaskListOutput), updates it, then answers.
  if (prompt.startsWith('!todo')) {
    const toolCall = (name, input, toolResult, text) => {
      const id = `toolu_${randomUUID().slice(0, 8)}`;
      send({ type: 'assistant', message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: MODEL, content: [{ type: 'tool_use', id, name, input }], stop_reason: 'tool_use', usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
      send({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text }] }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID(), tool_use_result: toolResult });
    };
    toolCall('TaskCreate', { subject: 'Read the code', description: 'Read it', activeForm: 'Reading the code' }, { task: { id: '1', subject: 'Read the code' } }, 'Task #1 created successfully: Read the code');
    toolCall('TaskCreate', { subject: 'Fix the bug', description: 'Fix it', activeForm: 'Fixing the bug' }, { task: { id: '2', subject: 'Fix the bug' } }, 'Task #2 created successfully: Fix the bug');
    toolCall('TaskUpdate', { taskId: '1', status: 'completed' }, { success: true, taskId: '1', updatedFields: ['status'] }, 'Updated task #1 status');
    toolCall('TaskUpdate', { taskId: '2', status: 'in_progress' }, { success: true, taskId: '2', updatedFields: ['status'] }, 'Updated task #2 status');
    finish('checklist made');
    return;
  }
  // ticket 200: `!task` starts a foreground shell task and waits on it; "Move to background" (control request background_tasks) ends the wait.
  if (prompt.startsWith('!task')) {
    send({ type: 'system', subtype: 'task_started', task_id: 'bg1', tool_use_id: 'toolu_bg1', description: 'sleep 600', task_type: 'local_bash', is_backgrounded: false, uuid: randomUUID(), session_id: sessionId });
    fgTask = () => finish('the shell task now runs in the background');
    log({ event: 'task-started', sessionId });
    return;
  }
  // IDX-237: `!workflow` runs a Workflow like SDK 0.3.314 documents it (sdk-tools.d.ts WorkflowInput/WorkflowOutput, task_started.workflow_name):
  // the call carries a pure-literal `meta` with phases, the result (async_launched) names the run, transcripts folder and script, then
  // task_started (local_workflow) and ONE task_progress with aggregate usage only. No phase, per-agent or cost event is sent, because none exists.
  if (prompt.startsWith('!workflow')) {
    const id = `toolu_wf_${randomUUID().slice(0, 8)}`;
    const script = "export const meta = { name: 'review-changes', description: 'Review', phases: [{ title: 'Review', detail: 'Each dimension' }, { title: 'Verify' }] }\nawait phase('Review')";
    send({ type: 'assistant', message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: MODEL, content: [{ type: 'tool_use', id, name: 'Workflow', input: { script } }], stop_reason: 'tool_use', usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
    send({ type: 'system', subtype: 'task_started', task_id: 'wf1', tool_use_id: id, description: 'review-changes', task_type: 'local_workflow', workflow_name: 'review-changes', run_id: 'run-1', is_backgrounded: true, uuid: randomUUID(), session_id: sessionId });
    send({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Workflow launched in the background' }] }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID(),
      tool_use_result: { status: 'async_launched', taskId: 'wf1', taskType: 'local_workflow', workflowName: 'review-changes', runId: 'run-1', transcriptDir: '/tmp/idx-fake-workflow/wf1', scriptPath: '/tmp/idx-fake-workflow/wf1.js' } });
    send({ type: 'system', subtype: 'task_progress', task_id: 'wf1', description: 'review-changes', usage: { total_tokens: 1500, tool_uses: 4, duration_ms: 5000 }, uuid: randomUUID(), session_id: sessionId });
    log({ event: 'workflow-sent', sessionId });
    finish('the workflow runs in the background');
    return;
  }
  // ticket 371: `!ask` makes the agent ask a question (AskUserQuestion), `!approve` ask permission for a Bash command, and finish only when
  // the host answers (a real can_use_tool control request). The answer is logged. Kill this process first and the request is dead.
  if (prompt.startsWith('!ask') || prompt.startsWith('!approve')) {
    const question = prompt.startsWith('!ask');
    writeTurn(uuid, prompt, `msg_${randomUUID()}`, 'I have a question for you.'); // the real CLI has the prompt in its transcript before it asks
    const request_id = `ask-${randomUUID()}`;
    waiting.set(request_id, (response) => { log({ event: question ? 'ask-answer' : 'approve-answer', sessionId, response }); finish('got your answer'); });
    send({ type: 'control_request', request_id, request: { subtype: 'can_use_tool', tool_use_id: `tu_${request_id}`,
      ...(question
        ? { tool_name: 'AskUserQuestion', input: { questions: [{ question: 'Token hook', header: 'Hook', multiSelect: false, options: [{ label: 'Allow once', description: 'Let it run this time' }, { label: 'Disable it', description: 'Turn the hook off' }, { label: 'Ask each time', description: 'Keep asking' }, { label: 'Never', description: 'Block it' }] }] } }
        : { tool_name: 'Bash', input: { command: 'sudo rm -rf /var/tmp/build', description: 'Remove the build output' } }) } });
    log({ event: 'ask-sent', sessionId, question });
    return;
  }
  if (prompt.startsWith('!elicit')) {
    const url = prompt.startsWith('!elicit:url');
    const request_id = `el-${randomUUID()}`;
    waiting.set(request_id, (response) => { log({ event: 'elicitation-answer', sessionId, response }); finish(`elicitation answered: ${JSON.stringify(response)}`); });
    send({ type: 'control_request', request_id, request: url
      ? { subtype: 'elicitation', mcp_server_name: 'figma', message: 'Sign in to Figma to continue', mode: 'url', url: 'https://www.figma.com/oauth?state=abc', elicitation_id: 'eid-1' }
      : { subtype: 'elicitation', mcp_server_name: 'github', message: 'Which repository should the issue go in?', mode: 'form',
          requested_schema: { type: 'object', properties: { repo: { type: 'string', title: 'Repository' }, draft: { type: 'boolean', title: 'Draft' }, labels: { type: 'array', title: 'Labels', items: { type: 'string', enum: ['bug', 'docs'] } } }, required: ['repo'] } } });
    log({ event: 'elicitation-sent', sessionId, url });
    return;
  }
  // IDX-401: `!suggest` ends the turn, then (like the real CLI, SDK 0.3.302 `promptSuggestions`) sends ONE prompt_suggestion after the
  // result, and only when the host asked for it in `initialize`; otherwise it sends none and says so in its log.
  if (prompt.startsWith('!suggest')) {
    finish('done, ready for the next step');
    if (suggestOn) { send({ type: 'prompt_suggestion', suggestion: 'run the tests and fix what fails', uuid: randomUUID(), session_id: sessionId }); log({ event: 'suggest-sent', sessionId }); }
    else log({ event: 'suggest-withheld', sessionId });
    return;
  }
  finish(`fake reply to: ${prompt.slice(0, 60)}`);
}).on('close', () => { log({ event: 'eof', sessionId }); process.exit(0); });
process.on('SIGTERM', () => { log({ event: 'sigterm', sessionId }); process.exit(143); });
void ballast;
