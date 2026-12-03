#!/usr/bin/env node
// A fake `claude` for the coordinator check (IDX-1587): speaks the Agent SDK's stream-json like fake-claude-sendnow.mjs, and PLAYS the
// coordinators and the Workers by SCRIPTED tool calls, so the check exercises the APP's side (tools, guards, state, screens). It never
// signs in and never calls a model. The tool calls go through the app's own tool server, started exactly as the app told the CLI to
// (`--mcp-config`: the idx-mcp stdio server with the chat's id and token in its env), and each call is shown as the CLI shows it: an
// assistant `tool_use` named `mcp__idx__<tool>`, a `can_use_tool` ask when the CLI would ask (not in `--allowedTools`, mode not bypass),
// and the tool's own answer as the `tool_result`.
//
// Who it plays is read from what the app handed this CLI at `initialize` (the standing instructions): "You are the CEO" = CEO,
// "You are the Team Lead" = Team Lead, anything else = a Worker or an ordinary chat. A prompt of a shape the role does not know is
// REFUSED on purpose (a `bad_shape` line in the log and an error result), like the other fakes: the check fails on any of them.
//
// Team Lead (the person's words or a hand-over):
//   what is being worked on?   idx_work_list, then idx_chat_status of the first working chat; the reply is a table of the tool's own words
//   hand out: <task>           idx_work_find first, then idx_worker_start (claude) with the task; the reply carries the Worker's link
//   follow up on <word>: <t>   idx_work_find <word>, then idx_chat_send of <t> to the owning chat (the same call every time)
//   from the CEO: <task>       the same as "hand out"
// CEO:
//   overview                   idx_projects_list, idx_work_list (all projects) and idx_chats_list; the reply is grouped by project
//   hand work to <project>: <task>   that project's Team Lead gets "From the CEO: <task>" by idx_chat_send; none yet: idx_team_lead makes it, then idx_chat_send
//   hand a follow up to <project>: <word>: <note>   the Team Lead gets "follow up on <word>: <note>" by idx_chat_send
// A message that starts with the app's marker line "[From <role>, on the Owner's request]" is read as the text after it.
// Everyone (also a Worker or an ordinary chat):
//   !call <tool> <json>        that exact tool call, as a model that tried it would make it; the answer goes to the log
//   !question                  an AskUserQuestion that waits for the person (a Worker's question)
//   !agents:<n>:<ms>           n background sub-agents (the SDK's task_started local_agent events) that run <ms>, then end; the turn ends at once (IDX-1620)
//   !hold:<ms>                 one long step, then the reply (a working chat)     !bg:<ms>   a background job that runs on after the reply
// Anything else: a plain reply "worker done: <first words>". Every step is appended to $FAKE_CLAUDE_LOG.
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
const flag = (n) => { const eq = argv.find((a) => a.startsWith(`${n}=`)); if (eq) return eq.slice(n.length + 1); const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const sessionId = flag('--resume') ?? flag('--session-id') ?? randomUUID();
const cwd = process.cwd();
let mode = flag('--permission-mode') ?? 'default';
const allowed = new Set((flag('--allowedTools') ?? '').split(',').filter(Boolean));
const disallowed = (flag('--disallowedTools') ?? '').split(',').filter(Boolean);
const log = (o) => { if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ t: Date.now(), pid: process.pid, sessionId, ...o }) + '\n'); };
let mcpSpec = null;
try { const raw = flag('--mcp-config'); mcpSpec = raw ? JSON.parse(raw).mcpServers?.idx ?? null : null; } catch { mcpSpec = null; }
// The chat's id and the permission the app gave it, as the app put them in the environment (never the token value).
log({ event: 'start', cwd, mode, allowedTools: [...allowed], disallowedTools: disallowed, hasMcp: mcpSpec !== null, idxChatId: process.env.IDX_CHAT_ID ?? mcpSpec?.env?.IDX_CHAT_ID ?? null, args: argv.filter((a) => !a.startsWith('--mcp-config') && !a.startsWith('--allowedTools')) });

const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b?.type === 'text' ? b.text : '')).join('') : '');
const assistant = (content) => send({ type: 'assistant', message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: 'default', content, stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
const toolResult = (id, output, isError = false) => send({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: output, is_error: isError }] }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
const result = (subtype, body) => send({ type: 'result', subtype, is_error: subtype !== 'success', duration_ms: 5, duration_api_ms: 5, num_turns: 1, ...(subtype === 'success' ? { result: body } : { errors: [] }), session_id: sessionId, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, modelUsage: {}, permission_denials: [], uuid: randomUUID() });
const state = (s) => { if (process.env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS) send({ type: 'system', subtype: 'session_state_changed', state: s, session_id: sessionId, uuid: randomUUID() }); };
const replay = (m) => send({ type: 'user', message: m.message, parent_tool_use_id: null, session_id: sessionId, uuid: m.uuid, isReplay: true });
const stripReminders = (s) => String(s).replace(/^(?:<system-reminder>[\s\S]*?<\/system-reminder>\s*)+/, '');

// A transcript in the format the Agent SDK reads, so a stopped chat can be resumed.
const projDir = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
let parent = null;
const writeTurn = (userUuid, prompt) => {
  mkdirSync(projDir, { recursive: true });
  const base = { sessionId, cwd, timestamp: new Date().toISOString(), isSidechain: false, userType: 'external', version: '2.1.295' };
  const u = { ...base, type: 'user', uuid: userUuid, parentUuid: parent, message: { role: 'user', content: prompt } };
  const a = { ...base, type: 'assistant', uuid: randomUUID(), parentUuid: userUuid, message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: 'fake', content: [{ type: 'text', text: `fake reply to: ${prompt.slice(0, 40)}` }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } };
  parent = a.uuid;
  appendFileSync(join(projDir, `${sessionId}.jsonl`), JSON.stringify(u) + '\n' + JSON.stringify(a) + '\n');
};

// ---------- control requests the app answers (permission asks) ----------
const waiting = new Map();
const call = (request) => new Promise((resolve) => { const id = randomUUID(); waiting.set(id, resolve); send({ type: 'control_request', request_id: id, request }); });
const goodAnswer = (a) => (a?.behavior === 'allow' && typeof a.updatedInput === 'object' && a.updatedInput !== null) || (a?.behavior === 'deny' && typeof a.message === 'string');

// ---------- the app's tool server, started as the app told this CLI to ----------
let server = null;
function startServer() {
  if (server) return server;
  if (!mcpSpec?.command) throw new Error('the app gave this CLI no tool server (--mcp-config)');
  const child = spawn(mcpSpec.command, mcpSpec.args ?? [], { env: { ...process.env, ...(mcpSpec.env ?? {}) }, stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map();
  let n = 0;
  createInterface({ input: child.stdout }).on('line', (line) => { let m; try { m = JSON.parse(line); } catch { return; } const p = pending.get(m.id); if (p) { pending.delete(m.id); p(m); } });
  child.stderr.on('data', () => undefined);
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = ++n;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`tool server did not answer ${method}`)); }, 40000);
    pending.set(id, (m) => { clearTimeout(timer); resolve(m); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  server = { child, ready: rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'fake-claude-coordinator', version: '0' } }).then(() => { child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n'); }), rpc };
  return server;
}
process.on('exit', () => { try { server?.child.kill(); } catch { /* gone */ } });

let aborted = false; // an interrupt: the running script stops at its next step
const nap = async (ms) => { const end = Date.now() + ms; while (Date.now() < end && !aborted) await sleep(Math.min(200, end - Date.now())); };

/** One tool call the way the CLI makes it: shown, asked when the CLI would ask, run through the app's tool server, answered. */
async function tool(name, args) {
  if (aborted) return { denied: true, isError: true, text: 'aborted', json: null };
  const full = `mcp__idx__${name}`;
  const id = `toolu_${randomUUID()}`;
  assistant([{ type: 'tool_use', id, name: full, input: args }]);
  if (!allowed.has(full) && mode !== 'bypassPermissions') {
    const a = await call({ subtype: 'can_use_tool', tool_name: full, input: args, tool_use_id: id });
    if (!goodAnswer(a)) { log({ event: 'bad_answer', tool: name, answer: a }); }
    log({ event: 'asked', tool: name, behavior: a?.behavior ?? 'cancelled' });
    if (a?.behavior !== 'allow') { toolResult(id, 'The user denied this action.', true); return { denied: true, isError: true, text: 'denied', json: null }; }
  }
  const s = startServer();
  await s.ready;
  const r = await s.rpc('tools/call', { name, arguments: args });
  const body = r.result ?? { content: [{ type: 'text', text: JSON.stringify(r.error ?? {}) }], isError: true };
  const out = (body.content ?? []).map((c) => c.text ?? '').join('');
  let json = null; try { json = JSON.parse(out); } catch { /* plain text */ }
  const isError = body.isError === true || json?.ok === false;
  toolResult(id, out, isError);
  log({ event: 'tool', tool: name, args, isError, code: json?.code ?? null, text: out.slice(0, 80000) });
  return { denied: false, isError, text: out, json: json?.data ?? json };
}

/** The Markdown link the tools hand a Team Lead for a chat, or the chat id when there is none. */
const linkOf = (o) => o?.link ?? o?.chats?.find((c) => c.role === 'owner')?.link ?? o?.chats?.[0]?.link ?? null;

// ---------- the roles ----------
let role = null; // 'ceo' | 'lead' | 'worker'
let initText = '';
const REPLY = [];
const reply = (t) => { REPLY.push(t); assistant([{ type: 'text', text: t }]); };

async function runLead(p) {
  let m;
  if (/^(what is being worked on|where are we|what is open|what needs me)/i.test(p)) {
    const wl = await tool('idx_work_list', {});
    const items = wl.json?.items ?? [];
    const busy = items.find((r) => r.state === 'working');
    const chatId = busy?.owner?.chatId ?? busy?.chats?.[0]?.chatId;
    if (chatId) await tool('idx_chat_status', { chatId });
    if (wl.isError) return reply(`refused: ${wl.text.slice(0, 200)}`);
    return reply(items.length === 0 ? 'Nothing is on record.' : items.map((r) => `| ${r.stateWord} | ${r.title ?? '(no title)'} | ${linkOf(r) ?? r.owner?.chatId ?? ''} |`).join('\n'));
  }
  if ((m = /^(?:hand out|from the ceo): ?([\s\S]+)$/i.exec(p))) {
    const task = m[1].trim();
    const words = task.replace(/!\S+/g, '').trim().split(/\s+/).slice(0, 3).join(' ') || 'work';
    await tool('idx_work_find', { query: words.length >= 2 ? words : 'work' });
    const r = await tool('idx_worker_start', { cli: 'claude', task });
    if (r.isError) return reply(`refused: ${r.text.slice(0, 300)}`);
    let link = r.json?.link ?? null;
    if (!link) { const ws = await tool('idx_workers', {}); const row = (ws.json?.workers ?? []).find((w) => w.workerId === r.json?.workerId) ?? (ws.json?.workers ?? []).at(-1); link = row?.link ?? null; }
    return reply(link ? `Started ${link}` : `Started worker ${r.json?.workerId ?? ''} (no link)`);
  }
  if ((m = /^follow up on (\S+): ?([\s\S]+)$/i.exec(p))) {
    const f = await tool('idx_work_find', { query: m[1] });
    if (f.isError) return reply(`refused: ${f.text.slice(0, 300)}`);
    const me = process.env.IDX_CHAT_ID ?? mcpSpec?.env?.IDX_CHAT_ID; // a coordinator skips its own chat: the person's words to it match their own text
    const row = (f.json?.rows ?? []).find((r) => (r.owner?.chatId ?? r.chats?.[0]?.chatId) !== me);
    const chatId = row?.owner?.chatId ?? row?.chats?.[0]?.chatId;
    if (!chatId) return reply('not on record');
    const s = await tool('idx_chat_send', { chatId, text: m[2].trim() });
    return reply(s.isError ? `refused: ${s.text.slice(0, 300)}` : `Already running in ${linkOf(row) ?? chatId}. Sent your note.`);
  }
  return bad(p);
}

async function runCeo(p) {
  let m;
  if (/^overview/i.test(p)) {
    const pl = await tool('idx_projects_list', {});
    const wl = await tool('idx_work_list', {});
    await tool('idx_chats_list', {});
    const names = new Map((pl.json?.projects ?? []).map((p) => [p.id, p.name]));
    const items = wl.json?.items ?? [];
    const by = new Map();
    for (const r of items) by.set(r.projectId, [...(by.get(r.projectId) ?? []), r]);
    const more = wl.json?.counts && items.length < wl.json.counts.open ? `\n(${items.length} of ${wl.json.counts.open} shown)` : '';
    return reply(([...by.entries()].map(([pid, rows]) => `## ${names.get(pid) ?? pid}\n${rows.map((r) => `| ${r.stateWord} | ${r.title ?? '(no title)'} | ${linkOf(r) ?? ''} |`).join('\n')}`).join('\n') || 'Nothing is on record.') + more);
  }
  if ((m = /^hand (work|a follow up) to (\S+): ?([\s\S]+)$/i.exec(p))) {
    const text = /follow/i.test(m[1]) ? m[3].trim().replace(/^/, 'follow up on ') : `From the CEO: ${m[3].trim()}`;
    const pl = await tool('idx_projects_list', {});
    const proj = (pl.json?.projects ?? []).find((x) => x.name === m[2] || x.id === m[2]);
    if (!proj) return reply(`not on record: no project called ${m[2]}`);
    const cl = await tool('idx_chats_list', { projectId: proj.id });
    const lead = (cl.json?.chats ?? []).find((c) => c.role === 'master' || /Team Lead/.test(c.title ?? ''));
    if (lead) {
      const s = await tool('idx_chat_send', { chatId: lead.id, text });
      return reply(s.isError ? `refused: ${s.text.slice(0, 300)}` : `Sent to ${lead.link ?? lead.id}`);
    }
    // None yet: idx_team_lead makes it (the CEO may, for any project), then the work goes to it by idx_chat_send.
    const tl = await tool('idx_team_lead', { projectId: proj.id });
    if (tl.isError || !tl.json?.chatId) return reply(`refused: ${tl.text.slice(0, 300)}`);
    const s2 = await tool('idx_chat_send', { chatId: tl.json.chatId, text });
    return reply(s2.isError ? `refused: ${s2.text.slice(0, 300)}` : `Sent to ${tl.json.link ?? tl.json.chatId}`);
  }
  return bad(p);
}

async function runAny(p) {
  let m;
  if ((m = /^!call (\S+) ?([\s\S]*)$/.exec(p))) {
    let args = {}; try { args = m[2].trim() ? JSON.parse(m[2]) : {}; } catch { return bad(p); }
    const r = await tool(m[1], args);
    log({ event: 'called', tool: m[1], isError: r.isError, denied: r.denied, code: (() => { try { return JSON.parse(r.text).code ?? null; } catch { return null; } })() });
    return reply(`${m[1]}: ${r.isError ? `refused: ${r.text.slice(0, 200)}` : 'ok'}`);
  }
  return null;
}

function bad(p) {
  log({ event: 'bad_shape', role, prompt: p.slice(0, 120) });
  process.stderr.write(`fake-claude-coordinator: no script for ${role}: ${p.slice(0, 80)}\n`);
  reply(`fake-claude-coordinator: no script for this prompt shape (${role})`);
  return 'bad';
}

/** A Worker (or an ordinary chat): directives anywhere in the brief. */
async function runWorker(full, t) {
  // The app hands a Worker a record first (Goal, Decisions, Instructions) and then "Task:" and the brief; only the brief carries directives.
  const p = full.includes('\n\nTask:\n') ? full.split('\n\nTask:\n').pop() : full;
  if (p.includes('!question')) {
    const questions = [{ question: 'Which images should I fix?', header: 'Images', multiSelect: false, options: [{ label: 'The unit PDFs (Recommended)', description: 'Add labelled diagrams.' }, { label: 'A different project', description: 'Tell me which folder.' }] }];
    const id = `toolu_${randomUUID()}`;
    assistant([{ type: 'tool_use', id, name: 'AskUserQuestion', input: { questions } }]);
    const a = await call({ subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input: { questions }, tool_use_id: id });
    log({ event: 'worker-answered', behavior: a?.behavior ?? 'cancelled', answers: a?.updatedInput?.answers ?? null });
    toolResult(id, a?.behavior === 'allow' ? `answered: ${JSON.stringify(a.updatedInput?.answers ?? null)}` : 'denied');
    return reply(`worker answered: ${JSON.stringify(a?.updatedInput?.answers ?? null)}`);
  }
  let m;
  if ((m = /!bg(?::(\d+))?/.exec(p))) {
    const taskId = `bg-${randomUUID().slice(0, 8)}`; const id = `toolu_${randomUUID()}`;
    assistant([{ type: 'text', text: 'Starting it in the background.' }, { type: 'tool_use', id, name: 'Bash', input: { command: 'npm run dev', run_in_background: true } }]);
    send({ type: 'system', subtype: 'task_started', task_id: taskId, tool_use_id: id, description: 'npm run dev', task_type: 'local_bash', is_backgrounded: true, uuid: randomUUID(), session_id: sessionId });
    toolResult(id, 'Command running in background');
    setTimeout(() => { send({ type: 'system', subtype: 'task_notification', task_id: taskId, tool_use_id: id, status: 'completed', summary: 'npm run dev finished', uuid: randomUUID(), session_id: sessionId }); log({ event: 'bg-done' }); }, Number(m[1] ?? 600000));
    return reply('It runs in the background.');
  }
  if ((m = /!agents:(\d+):(\d+)/.exec(p))) {
    const n = Number(m[1]); const ms = Number(m[2]);
    for (let k = 1; k <= n; k++) {
      const taskId = `ag-${k}-${randomUUID().slice(0, 6)}`; const id = `toolu_${taskId}`; const description = `Check area ${k}`;
      assistant([{ type: 'tool_use', id, name: 'Agent', input: { subagent_type: 'general-purpose', description, prompt: `Look at area ${k}`, run_in_background: true } }]);
      toolResult(id, `Async agent launched successfully. agentId: ${taskId}`);
      send({ type: 'system', subtype: 'task_started', task_id: taskId, tool_use_id: id, description, task_type: 'local_agent', subagent_type: 'general-purpose', is_backgrounded: true, uuid: randomUUID(), session_id: sessionId });
      const t0 = Date.now(); let i = 0;
      const tick = setInterval(() => {
        if (Date.now() - t0 < ms) { send({ type: 'system', subtype: 'task_progress', task_id: taskId, tool_use_id: id, description, summary: `area ${k}: step ${++i}`, last_tool_name: 'Read', usage: { total_tokens: 100 * i, tool_uses: i, duration_ms: i * 1000 }, uuid: randomUUID(), session_id: sessionId }); return; }
        clearInterval(tick);
        send({ type: 'system', subtype: 'task_notification', task_id: taskId, tool_use_id: id, status: 'completed', summary: `area ${k} done`, usage: { total_tokens: 100 * i, tool_uses: i, duration_ms: i * 1000 }, uuid: randomUUID(), session_id: sessionId });
        log({ event: 'agent-end', taskId });
      }, 1000);
      tick.unref?.();
    }
    log({ event: 'agents', n, ms });
    return reply(`started ${n} sub-agents in the background`);
  }
  if ((m = /!hold(?::(\d+))?/.exec(p))) {
    const id = `toolu_${randomUUID()}`;
    assistant([{ type: 'text', text: 'Running the long step.' }, { type: 'tool_use', id, name: 'Bash', input: { command: 'sleep 60', description: 'long step' } }]);
    t.phase = 'tool';
    await nap(Number(m[1] ?? 600000));
    if (aborted) { toolResult(id, '[Request interrupted by user for tool use]', true); return 'aborted'; }
    toolResult(id, 'long step done');
    return reply('long step finished');
  }
  return reply(`worker done: ${p.slice(0, 60)}`);
}

// ---------- the turn engine ----------
let turn = null;
const inbox = [];
let inited = false;
let initReq = null;

async function startTurn(m) {
  if (!inited) {
    inited = true;
    send({ type: 'system', subtype: 'init', session_id: sessionId, model: 'default', permissionMode: mode, claude_code_version: '2.1.295', slash_commands: [], tools: [], mcp_servers: mcpSpec ? [{ name: 'idx', status: 'connected' }] : [], cwd, apiKeySource: 'none', output_style: 'default', uuid: randomUUID() });
  }
  state('running');
  replay(m);
  const full = text(m.message?.content).trim();
  // A note from another coordinator on the person's request arrives as "[From CEO, on the Owner's request]" and a line break, then its text (the app's own marker).
  const marked = /^\[(From [^\]]+)\]\n([\s\S]*)$/.exec(stripReminders(full).trim());
  const from = marked?.[1] ?? null;
  const prompt = (marked ? marked[2] : stripReminders(full)).trim();
  const origin = m.origin?.kind ?? null;
  log({ event: 'turn', prompt: prompt.slice(0, 200), full, origin, role, from });
  writeTurn(m.uuid ?? randomUUID(), prompt);
  const t = { phase: null };
  turn = t; aborted = false; REPLY.length = 0;
  let outcome;
  try {
    const any = await runAny(prompt);
    outcome = any !== null ? any : role === 'lead' ? await runLead(prompt) : role === 'ceo' ? await runCeo(prompt) : await runWorker(prompt, t);
  } catch (e) {
    log({ event: 'script_error', error: String(e?.stack ?? e).slice(0, 600) });
    reply(`fake-claude-coordinator: ${String(e?.message ?? e).slice(0, 200)}`);
    outcome = 'bad';
  }
  if (turn !== t) return;
  turn = null;
  log({ event: 'end', how: aborted ? 'interrupted' : outcome === 'bad' ? 'bad' : 'done', reply: REPLY.join('\n').slice(0, 4000) });
  if (aborted) result('error_during_execution', undefined);
  else result('success', REPLY.join('\n'));
  aborted = false;
  const next = inbox.shift();
  if (next) void startTurn(next); else state('idle');
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.type === 'control_response') { const r = waiting.get(m.response?.request_id); waiting.delete(m.response?.request_id); r?.(m.response?.response ?? {}); return; }
  if (m.type === 'control_request') {
    const sub = m.request?.subtype;
    if (sub === 'set_permission_mode') { mode = m.request.mode; log({ event: 'mode', mode }); }
    if (sub === 'interrupt') { log({ event: 'interrupt' }); aborted = true; for (const [id, r] of waiting) { waiting.delete(id); r({ behavior: 'deny', message: 'interrupted' }); } }
    if (sub === 'initialize') {
      initReq = m.request;
      initText = JSON.stringify({ ...m.request, hooks: undefined });
      role = /You are the CEO\b/.test(initText) ? 'ceo' : /You are the Team Lead\b/.test(initText) ? 'lead' : 'worker';
      log({ event: 'init', role, systemPromptChars: initText.length, keys: Object.keys(m.request), hooks: Object.keys(m.request.hooks ?? {}), instructions: (/You are the (?:CEO|Team Lead)[^"]{0,400}/.exec(initText) ?? [''])[0], neverEdit: /Never edit files and never run commands/.test(initText) });
    }
    const response = sub === 'initialize'
      ? { commands: [], agents: [], output_style: 'default', available_output_styles: ['default'], models: [{ value: 'default', displayName: 'Default', description: 'Fake' }], account: { email: 'fake@example.invalid', subscriptionType: 'max' } }
      : {};
    send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
    return;
  }
  if (m.type !== 'user') return;
  log({ event: 'user', uuid: m.uuid, priority: m.priority ?? null, origin: m.origin?.kind ?? null, text: text(m.message?.content).slice(0, 100), turnRunning: !!turn });
  if (!turn) { void startTurn(m); return; }
  inbox.push(m);
}).on('close', () => { log({ event: 'eof' }); process.exit(0); });
process.on('SIGTERM', () => { log({ event: 'sigterm' }); process.exit(143); });
void initReq; void sleep;
