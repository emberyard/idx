#!/usr/bin/env node
// A fake `claude` for the trust check (ticket 169/170): speaks the Agent SDK's stream-json like fake-claude-sdk.mjs, and
// decides whether a tool would ASK the way the real CLI's permission modes do: bypassPermissions never asks, acceptEdits
// asks for Bash but not Edit, default/anything else asks for both. An ask is a real `can_use_tool` control request; the
// outcome (asked / ran without asking, with the mode in force) goes to $FAKE_CLAUDE_LOG. At start it also logs whether
// $HOME/.claude.json (or $CLAUDE_CONFIG_DIR/.claude.json) marks its cwd `hasTrustDialogAccepted` (the TUI would show its
// trust dialog when not). Prompts: `!cmd <command>` (that command, IDX-660), `!bash` (ls, safe), `!caution` (node build.js), `!sudo` (serious) and `!edit` run that tool; anything else is a plain reply. Never signs in.
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const argv = process.argv.slice(2);
if (argv.includes('--version')) { process.stdout.write('2.1.295 (Claude Code)\n'); process.exit(0); }
if (argv[0] === 'auth') { process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'fake@example.invalid' }) + '\n'); process.exit(0); }
const flag = (n) => { const eq = argv.find((a) => a.startsWith(`${n}=`)); if (eq) return eq.slice(n.length + 1); const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const sessionId = flag('--resume') ?? flag('--session-id') ?? randomUUID();
const cwd = process.cwd();
let mode = flag('--permission-mode') ?? 'default';
const log = (o) => { if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ t: Date.now(), pid: process.pid, ...o }) + '\n'); };
let trusted = false;
try {
  const file = join(process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json');
  if (existsSync(file)) trusted = JSON.parse(readFileSync(file, 'utf8')).projects?.[cwd]?.hasTrustDialogAccepted === true;
} catch { /* unreadable: not trusted */ }
log({ event: 'start', sessionId, cwd, mode, trusted, args: argv });

const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const waiting = new Map();
const ask = (tool, input, suggestions) => new Promise((resolve) => {
  const id = randomUUID();
  waiting.set(id, resolve);
  send({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: tool, input, tool_use_id: `tu_${id}`, ...(suggestions ? { permission_suggestions: suggestions } : {}) } });
});
// IDX-660: the SDK's PermissionResult shape; anything else is logged as a bad answer (the harness fails on it).
const goodAnswer = (a) => (a?.behavior === 'allow' && typeof a.updatedInput === 'object' && a.updatedInput !== null && (a.updatedPermissions === undefined || Array.isArray(a.updatedPermissions)))
  || (a?.behavior === 'deny' && typeof a.message === 'string');
const text = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b?.type === 'text' ? b.text : '')).join('') : '');
let inited = false;
// IDX-739: the SDK's hook callbacks (registered in `initialize`). Before a tool runs, the fake calls every matching PreToolUse
// callback as the real CLI does (`hook_callback` control request) with `permission_mode` = the mode in force. Measured on the real
// CLI 2.1.295 in bypassPermissions: a callback answering `ask` makes the CLI call can_use_tool; `deny` blocks; nothing = mode decides.
let hooks = {};
const call = (request) => new Promise((resolve) => { const id = randomUUID(); waiting.set(id, resolve); send({ type: 'control_request', request_id: id, request }); });
async function preToolUse(tool, input, toolUseId) {
  let decision = null; let reason;
  for (const entry of hooks.PreToolUse ?? []) {
    if (entry.matcher && !entry.matcher.split('|').includes(tool)) continue;
    for (const id of entry.hookCallbackIds ?? []) {
      const out = await call({ subtype: 'hook_callback', callback_id: id, tool_use_id: toolUseId, input: { session_id: sessionId, transcript_path: '/dev/null', cwd, hook_event_name: 'PreToolUse', permission_mode: mode, tool_name: tool, tool_input: input, tool_use_id: toolUseId } });
      const d = out?.hookSpecificOutput?.permissionDecision;
      if (d === 'deny' || (d === 'ask' && decision !== 'deny') || (d === 'allow' && decision === null)) { decision = d; reason = out.hookSpecificOutput.permissionDecisionReason; }
    }
  }
  return { decision, reason };
}

createInterface({ input: process.stdin }).on('line', async (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.type === 'control_response') { waiting.get(m.response?.request_id)?.(m.response?.response ?? {}); waiting.delete(m.response?.request_id); return; }
  if (m.type === 'control_request') {
    if (m.request?.subtype === 'set_permission_mode') { mode = m.request.mode; log({ event: 'mode', mode }); }
    if (m.request?.subtype === 'initialize') hooks = m.request.hooks ?? {};
    const response = m.request?.subtype === 'initialize'
      ? { commands: [], agents: [], output_style: 'default', available_output_styles: ['default'], models: [{ value: 'default', displayName: 'Default', description: 'Fake' }], account: { email: 'fake@example.invalid', subscriptionType: 'max' } }
      : {};
    send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
    return;
  }
  if (m.type !== 'user') return;
  if (!inited) {
    inited = true;
    send({ type: 'system', subtype: 'init', session_id: sessionId, model: 'default', permissionMode: mode, claude_code_version: '2.1.295', slash_commands: [], tools: [], mcp_servers: [], cwd, apiKeySource: 'none', output_style: 'default', uuid: randomUUID() });
  }
  const prompt = String(text(m.message?.content).trim()).replace(/^(?:<system-reminder>[\s\S]*?<\/system-reminder>\s*)+/, '') /* IDX-662: hidden context ahead of the message */;
  // IDX-660: `!cmd <command>` asks for that exact shell command, with the CLI's own "always" rule offer (first word + sub-command).
  const custom = prompt.startsWith('!cmd ') ? prompt.slice(5).trim() : null;
  const tool = custom !== null || /^!(bash|sudo|caution)/.test(prompt) ? 'Bash' : prompt.startsWith('!edit') ? 'Edit' : null;
  const command = custom ?? (prompt.startsWith('!sudo') ? 'sudo rm -rf /tmp/x' : prompt.startsWith('!caution') ? 'node build.js' : 'ls');
  if (tool) {
    const input = tool === 'Bash' ? { command } : { file_path: join(cwd, 'a.txt'), old_string: 'a', new_string: 'b' };
    const hook = await preToolUse(tool, input, `tu_hook_${randomUUID()}`);
    if (hook.decision !== null) log({ event: 'hook', tool, command, mode, decision: hook.decision, reason: hook.reason });
    const asks = hook.decision === 'ask' || (hook.decision !== 'allow' && hook.decision !== 'deny' && mode !== 'bypassPermissions' && !(mode === 'acceptEdits' && tool === 'Edit'));
    if (hook.decision === 'deny') log({ event: 'denied', tool, command, mode });
    else if (asks) {
      const suggestions = custom !== null ? [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: `${custom.split(/\s+/).slice(0, 3).join(' ')}:*` }], behavior: 'allow', destination: 'localSettings' }] : undefined;
      const answer = await ask(tool, tool === 'Bash' ? { command, description: custom !== null ? 'Check the instance' : undefined } : { file_path: join(cwd, 'a.txt'), old_string: 'a', new_string: 'b' }, suggestions);
      if (!goodAnswer(answer)) { log({ event: 'bad_answer', answer }); process.stderr.write(`fake-claude-perm: wrong answer shape ${JSON.stringify(answer)}\n`); }
      log({ event: 'asked', tool, command, mode, behavior: answer.behavior ?? 'cancelled', updatedPermissions: answer.updatedPermissions });
    } else log({ event: 'ran', tool, mode });
  }
  // IDX-742: `!ask` (options, one marked Recommended), `!askfree` (no options), `!askrisk` (options about deploying): an AskUserQuestion that waits for an answer.
  if (/^!ask(free|risk|draft|preview)?$/.test(prompt)) {
    const kind = prompt.slice(4);
    // `!askdraft`: two long drafts written as text first, then the question that refers to them. `!askpreview`: options that carry a `preview`.
    if (kind === 'draft' || kind === 'preview') {
      const drafts = ['Draft 1, support ticket', '', 'Subject: Quota request for 80 CPU and 4 GPU', ...Array.from({ length: 14 }, (_, i) => `Line ${i + 1} of the ticket body that says what we need and why.`), '', 'Draft 2, email', '', 'Hi Satyam,', ...Array.from({ length: 10 }, (_, i) => `Email line ${i + 1}, with the ticket number.`)].join('\n');
      send({ type: 'assistant', message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: 'default', content: [{ type: 'text', text: drafts }], stop_reason: 'tool_use', usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
    }
    const opt = (label, description, preview) => ({ label, description, ...(preview ? { preview } : {}) });
    const questions = kind === 'draft' || kind === 'preview' ? [{ question: 'Two drafts above: a new support ticket, then an email. Send both as written?', header: 'Send', multiSelect: false,
      options: [opt('Send both (Recommended)', 'File the ticket now, then email.', kind === 'preview' ? 'TICKET\nSubject: Quota request\nWe need 80 CPU and 4 GPU.\n\nEMAIL\nHi Satyam, ticket attached.' : ''), opt('Ticket only', 'File the ticket; do not email yet.', kind === 'preview' ? 'TICKET\nSubject: Quota request\nWe need 80 CPU and 4 GPU.' : ''), opt('Change wording', 'Tell me what to change; nothing is sent.')] }]
      : [kind === 'free' ? { question: 'What should the file be called?', header: 'Name', multiSelect: false, options: [] }
      : kind === 'risk' ? { question: 'Deploy to production now?', header: 'Deploy', multiSelect: false, options: [{ label: 'Yes (Recommended)', description: '' }, { label: 'No', description: '' }] }
      : { question: 'Which test runner?', header: 'Runner', multiSelect: false, options: [{ label: 'jest', description: '' }, { label: 'vitest (Recommended)', description: '' }] }];
    const answer = await ask('AskUserQuestion', { questions });
    log({ event: 'asked', tool: 'AskUserQuestion', command: prompt, mode, behavior: answer.behavior ?? 'cancelled', answers: answer.updatedInput?.answers });
  }
  const reply = `fake reply to: ${prompt.slice(0, 40)}`;
  const msgId = `msg_${randomUUID()}`;
  send({ type: 'assistant', message: { id: msgId, type: 'message', role: 'assistant', model: 'default', content: [{ type: 'text', text: reply }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
  send({ type: 'result', subtype: 'success', is_error: false, duration_ms: 5, duration_api_ms: 5, num_turns: 1, result: reply, session_id: sessionId, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, uuid: randomUUID() });
}).on('close', () => process.exit(0));
