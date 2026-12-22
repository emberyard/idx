#!/usr/bin/env node
// IDX-1877 prototype pictures only: a fake `claude` for one believable busy scene. Speaks the Agent SDK's stream-json like fake-claude-sendnow.mjs.
// Never signs in, never calls a model. What a turn does is picked by words in the prompt: "Speed up" = a helper, a background job and a running step;
// "migration" = one Bash approval; anything else = one long running step.
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
{ const p = process.ppid; setInterval(() => { if (process.ppid !== p || process.ppid === 1) process.exit(0); }, 2000).unref(); setTimeout(() => process.exit(0), 1800000).unref(); }
const argv = process.argv.slice(2);
if (argv.includes('--version')) { process.stdout.write('2.1.295 (Claude Code)\n'); process.exit(0); }
if (argv[0] === 'auth') { process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'fake@example.invalid' }) + '\n'); process.exit(0); }
const flag = (n) => { const eq = argv.find((a) => a.startsWith(`${n}=`)); if (eq) return eq.slice(n.length + 1); const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const sessionId = flag('--resume') ?? flag('--session-id') ?? randomUUID();
const cwd = process.cwd();
const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const text = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b?.type === 'text' ? b.text : '')).join('') : '');
const base = () => ({ session_id: sessionId, uuid: randomUUID() });
const assistant = (content) => send({ type: 'assistant', message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: 'claude-opus-5-5', content, stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, ...base() });
const toolResult = (id, output, isError = false) => send({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: output, is_error: isError }] }, parent_tool_use_id: null, ...base() });
const started = (o) => send({ type: 'system', subtype: 'task_started', ...o, ...base() });
let inited = false;
function turn(m) {
  if (!inited) { inited = true; send({ type: 'system', subtype: 'init', model: 'claude-opus-5-5', permissionMode: 'default', claude_code_version: '2.1.295', slash_commands: [], tools: [], mcp_servers: [], cwd, apiKeySource: 'none', output_style: 'default', ...base() }); }
  if (process.env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS) send({ type: 'system', subtype: 'session_state_changed', state: 'running', ...base() });
  send({ type: 'user', message: m.message, parent_tool_use_id: null, session_id: sessionId, uuid: m.uuid, isReplay: true });
  const prompt = text(m.message?.content).replace(/^(?:<system-reminder>[\s\S]*?<\/system-reminder>\s*)+/, '');
  if (/Speed up/.test(prompt)) {
    assistant([{ type: 'text', text: 'I will time the suite first, then look at the slowest files.' }, { type: 'tool_use', id: 'toolu_s1', name: 'Bash', input: { command: 'pnpm vitest run --reporter=json > timing.json', description: 'Time every test file' } }]);
    setTimeout(() => {
      toolResult('toolu_s1', 'Test Files  212 passed\nDuration  318.40s');
      assistant([{ type: 'tool_use', id: 'toolu_s2', name: 'Read', input: { file_path: 'vitest.config.ts' } }, { type: 'tool_use', id: 'toolu_s3', name: 'Grep', input: { pattern: 'beforeEach\\(async', path: 'src' } }]);
      toolResult('toolu_s2', 'export default { test: { pool: "forks" } }'); toolResult('toolu_s3', 'src/cart/cart.test.ts\nsrc/orders/orders.test.ts\nsrc/users/users.test.ts');
      assistant([{ type: 'text', text: 'Three files start a new database for every test. They take 190 of the 318 seconds. A helper is checking whether they can share one.' },
        { type: 'tool_use', id: 'toolu_h', name: 'Agent', input: { description: 'Find tests that can share a database', subagent_type: 'Explore', prompt: 'look', run_in_background: true } },
        { type: 'tool_use', id: 'toolu_b', name: 'Bash', input: { command: 'pnpm vitest --watch src/cart', description: 'Watch the cart tests', run_in_background: true } }]);
      started({ task_id: 'h1', tool_use_id: 'toolu_h', description: 'Find tests that can share a database', task_type: 'local_agent', subagent_type: 'Explore', is_backgrounded: true });
      toolResult('toolu_h', 'Async agent launched successfully. The agent is working in the background.');
      started({ task_id: 'b1', tool_use_id: 'toolu_b', description: 'Watch the cart tests', task_type: 'local_bash', is_backgrounded: true });
      toolResult('toolu_b', 'Command running in background with ID: b1.');
      setTimeout(() => send({ type: 'system', subtype: 'task_progress', task_id: 'h1', tool_use_id: 'toolu_h', description: 'Find tests that can share a database', summary: 'Reading src/orders/orders.test.ts', usage: { total_tokens: 18200, tool_uses: 9, duration_ms: 21000 }, ...base() }), 700);
      assistant([{ type: 'tool_use', id: 'toolu_s4', name: 'Bash', input: { command: 'pnpm vitest run src/orders', description: 'Run the order tests with one shared database' } }]);
    }, 1500);
  } else if (/migration/.test(prompt)) {
    assistant([{ type: 'text', text: 'The migration adds an index to `orders.customer_id`. I checked it on a copy: 1.2 million rows, 4 seconds, no lock on reads. The next step changes the staging database.' }]);
    send({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'pnpm db:migrate --env staging', description: 'Run the index migration on staging' }, tool_use_id: 'toolu_ask' } });
  } else {
    assistant([{ type: 'text', text: 'Reading the merged changes since the last release.' }, { type: 'tool_use', id: 'toolu_x', name: 'Bash', input: { command: 'git log --oneline v2.3..HEAD', description: 'List the merged changes' } }]);
  }
}
createInterface({ input: process.stdin }).on('line', (line) => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.type === 'control_request') {
    const sub = m.request?.subtype;
    const response = sub === 'initialize'
      ? { commands: [], agents: [], output_style: 'default', available_output_styles: ['default'], models: [{ value: 'claude-opus-5-5', displayName: 'Claude Opus 5.5', description: 'Sample' }, { value: 'default', displayName: 'Default (recommended)', description: 'Opus' }, { value: 'opus', displayName: 'Opus', description: 'Most capable', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high'] }], account: { email: 'fake@example.invalid', subscriptionType: 'max' } }
      : sub === 'get_context_usage' ? { totalTokens: 62000, maxTokens: 200000, rawMaxTokens: 200000, percentage: 31, categories: [], gridRows: [], model: 'default', memoryFiles: [], mcpTools: [], agents: [], isAutoCompactEnabled: true, apiUsage: null } : {};
    send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
    return;
  }
  if (m.type === 'user') turn(m);
});
