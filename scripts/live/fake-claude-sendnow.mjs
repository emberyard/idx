#!/usr/bin/env node
// A fake `claude` for the Send now check (ticket 199): speaks the Agent SDK's stream-json like fake-claude-sdk.mjs, but
// runs LONG turns and orders a message sent mid-turn exactly as the real CLI does (measured 2026-10-15 against the real
// binary, SDK 0.3.296, behind a local fake API: `priority: 'next'` waits for the running tool and is read in the SAME turn;
// `priority: 'now'` cuts a reply being written at once, but lets a running tool finish; a pending approval is dismissed
// (never approved); an interrupt kills the running tool). Prompts: `!long` (a tool call that runs $FAKE_TOOL_MS, default
// 6000), `!stream` (a reply written over $FAKE_STREAM_MS, default 8000), `!ask [command]` (a Bash approval the user must answer),
// `!silent:<ms>` (one step that returns at once, then the agent says nothing for that long with no tool open);
// anything else answers at once. Ticket 347 adds `!agents` (three parallel sub-agents that start together, show a progress line and
// end at 3, 6 and 9 s; then the parent answers) and `!bg` (a background shell that starts, the turn answers and ends at once, and the shell
// runs on for $FAKE_BG_MS, default 8000, then reports done). Every step is appended to $FAKE_CLAUDE_LOG. Never signs in, never calls a model.
// IDX-689: a 'now' message that says the person typed it (`origin: { kind: 'human' }`) while a shell command runs moves that command to the
// background (it keeps running and reports when done) and is read in the SAME turn, as the Agent SDK docs describe for CLI 2.1.286+ (read
// 28 Oct 2026; documented, not measured here). Without that origin the 2026-10-15 measured order above stands. `!kokoro` is Rahul's 28 Oct
// chat: a background researcher sub-agent, then ONE long shell command ($FAKE_TOOL_MS) with Claude's description of it.
// IDX-739: the fake also plays the CLI's HOOKS: it keeps the hook callbacks the SDK registered at initialize and sends `hook_callback` control requests the way
// the CLI does. `!midrun` = a long step whose mid-turn message is read with NO reply text after it, then the Stop hook (a block makes it answer, once);
// `!wait <command>` = a Bash call that goes through PreToolUse first (a deny is returned as the tool result); `!expected` = a reply that opens with an
// "Expected: …" line before a long step; `!longreply` = a 60-line answer with headings.
import { appendFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';

const argv = process.argv.slice(2);
if (argv.includes('--version')) { process.stdout.write('2.1.295 (Claude Code)\n'); process.exit(0); }
if (argv[0] === 'auth') { process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'fake@example.invalid' }) + '\n'); process.exit(0); }
const flag = (n) => { const eq = argv.find((a) => a.startsWith(`${n}=`)); if (eq) return eq.slice(n.length + 1); const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const sessionId = flag('--resume') ?? flag('--session-id') ?? randomUUID();
const cwd = process.cwd();
const TOOL_MS = Number(process.env.FAKE_TOOL_MS ?? 6000);
const STREAM_MS = Number(process.env.FAKE_STREAM_MS ?? 8000);
const log = (o) => { if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ t: Date.now(), pid: process.pid, sessionId, ...o }) + '\n'); };
log({ event: 'start', sessionId, args: argv, configDir: process.env.CLAUDE_CONFIG_DIR ?? null });

const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const state = (s) => { if (process.env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS) send({ type: 'system', subtype: 'session_state_changed', state: s, session_id: sessionId, uuid: randomUUID() }); };
const text = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b?.type === 'text' ? b.text : '')).join('') : '');
const assistant = (content) => send({ type: 'assistant', message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: 'default', content, stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
const toolResult = (id, output, isError = false) => send({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: output, is_error: isError }] }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
const result = (subtype, body) => send({ type: 'result', subtype, is_error: subtype !== 'success', duration_ms: 5, duration_api_ms: 5, num_turns: 1, ...(subtype === 'success' ? { result: body } : { errors: [] }), session_id: sessionId, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, modelUsage: {}, permission_denials: [], uuid: randomUUID() });
const replay = (m) => { send({ type: 'user', message: m.message, parent_tool_use_id: null, session_id: sessionId, uuid: m.uuid, isReplay: true }); log({ event: 'replay', uuid: m.uuid, text: String(text(m.message?.content)).replace(/^(?:<system-reminder>[\s\S]*?<\/system-reminder>\s*)+/, '').slice(0, 60) }); /* IDX-662: the typed text, after hidden context */ };

// A transcript in the format the Agent SDK reads (so a stopped chat can be resumed), like fake-claude-sdk.mjs.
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

/** The running turn: { phase: 'tool' | 'stream' | 'ask', toolId, timer, finish(how) } or null. */
let turn = null;
const inbox = []; // messages that arrived while a turn ran: { uuid, priority, message }
let inited = false;
const waiting = new Map(); // can_use_tool request id -> resolve
let hookReg = {}; // IDX-739: { Event: [{ matcher, hookCallbackIds }] }, as the SDK registers it at initialize
/** IDX-739: run every registered hook callback of an event (the matcher is a regex on the tool name) and resolve with their outputs. */
function hookCall(event, toolName, input) {
  const ids = (hookReg[event] ?? []).filter((e) => !e.matcher || (toolName !== undefined && new RegExp(`^(?:${e.matcher})$`).test(toolName))).flatMap((e) => e.hookCallbackIds ?? []);
  return Promise.all(ids.map((cb) => new Promise((resolve) => {
    const id = randomUUID();
    waiting.set(id, (r) => { waiting.delete(id); resolve(r); });
    send({ type: 'control_request', request_id: id, request: { subtype: 'hook_callback', callback_id: cb, input: { hook_event_name: event, session_id: sessionId, transcript_path: '', cwd, ...input }, ...(input.tool_use_id ? { tool_use_id: input.tool_use_id } : {}) } });
  })));
}

function startTurn(m) {
  if (!inited) {
    inited = true;
    send({ type: 'system', subtype: 'init', session_id: sessionId, model: 'default', permissionMode: 'default', claude_code_version: '2.1.295', slash_commands: [], tools: [], mcp_servers: [], cwd, apiKeySource: 'none', output_style: 'default', uuid: randomUUID() });
  }
  state('running');
  replay(m);
  const full = text(m.message?.content).trim();
  const prompt = String(full).replace(/^(?:<system-reminder>[\s\S]*?<\/system-reminder>\s*)+/, '') /* IDX-662: hidden context ahead of the message */;
  log({ event: 'turn', prompt: prompt.slice(0, 60), full }); // IDX-357: the whole text, to see what rode ahead of the prompt
  writeTurn(m.uuid ?? randomUUID(), prompt);
  const t = { phase: null, toolId: null, timer: null, folded: [], prompt, finish: null };
  turn = t;
  const end = (how, reply) => {
    clearTimeout(t.timer);
    if (turn !== t) return;
    turn = null;
    log({ event: 'end', how, prompt: prompt.slice(0, 40), folded: t.folded.map((f) => f.slice(0, 40)) });
    if (how === 'interrupted') result('error_during_execution', undefined);
    else result('success', reply);
    next();
  };
  t.finish = end;
  if (prompt.startsWith('!kokoro')) {
    const [, toolMs, bgMs] = /^!kokoro(?::(\d+))?(?::(\d+))?/.exec(prompt) ?? []; // `!kokoro:45000:90000`: the shell command's and the sub-agent's ms
    const ag = { id: `toolu_${randomUUID()}`, task: 'bg-research' };
    assistant([{ type: 'text', text: 'Researching in the background while I set up TTS.' }, { type: 'tool_use', id: ag.id, name: 'Agent', input: { description: 'Research animated explainer styles', subagent_type: 'researcher', prompt: 'look', run_in_background: true } }]);
    send({ type: 'system', subtype: 'task_started', task_id: ag.task, tool_use_id: ag.id, description: 'Research animated explainer styles', task_type: 'local_agent', subagent_type: 'researcher', is_backgrounded: true, uuid: randomUUID(), session_id: sessionId });
    toolResult(ag.id, 'Async agent launched successfully. The agent is working in the background.');
    setTimeout(() => { send({ type: 'system', subtype: 'task_notification', task_id: ag.task, tool_use_id: ag.id, status: 'completed', summary: 'research done', uuid: randomUUID(), session_id: sessionId }); log({ event: 'bg-done', task: ag.task }); }, Number(bgMs ?? process.env.FAKE_BG_MS ?? 8000));
    longTool(t, end, 'python3 -m venv .venv && .venv/bin/pip install kokoro soundfile && .venv/bin/python tts_test.py', 'Install local Kokoro TTS into a venv and retry the test line', Number(toolMs ?? TOOL_MS));
  } else if (prompt.startsWith('!midreply')) {
    midrunTool(t, end, Number(/^!midreply:(\d+)/.exec(prompt)?.[1] ?? TOOL_MS), true); // the agent writes reply text after reading the message
  } else if (prompt.startsWith('!midrun')) {
    midrunTool(t, end, Number(/^!midrun:(\d+)/.exec(prompt)?.[1] ?? TOOL_MS));
  } else if (prompt.startsWith('!wait ')) {
    const command = prompt.slice(6);
    t.phase = 'tool'; t.toolId = `toolu_${randomUUID()}`;
    assistant([{ type: 'text', text: 'Waiting for it.' }, { type: 'tool_use', id: t.toolId, name: 'Bash', input: { command } }]);
    hookCall('PreToolUse', 'Bash', { tool_name: 'Bash', tool_input: { command }, tool_use_id: t.toolId }).then((outs) => {
      const deny = outs.map((o) => o?.hookSpecificOutput).find((h) => h?.permissionDecision === 'deny');
      log({ event: 'pretool', command, denied: !!deny, reason: deny?.permissionDecisionReason ?? null });
      if (turn !== t) return;
      toolResult(t.toolId, deny ? `Denied by hook: ${deny.permissionDecisionReason}` : 'ran', !!deny);
      assistant([{ type: 'text', text: deny ? 'It was held back.' : 'It ran.' }]);
      end('done', 'x');
    });
  } else if (prompt.startsWith('!expected')) {
    longTool(t, end, 'sleep 3', 'long step', Number(/^!expected:(\d+)/.exec(prompt)?.[1] ?? TOOL_MS), 'Checking the build.\nExpected: about 1 minute.');
  } else if (prompt.startsWith('!longreply')) {
    const body = ['The build passes.', 'Two things matter below.', '', '## Evidence', ...Array.from({ length: 30 }, (_, i) => `- fact number ${i + 1}`), '', '## Next steps', ...Array.from({ length: 22 }, (_, i) => `- step number ${i + 1}`)].join('\n');
    assistant([{ type: 'text', text: body }]);
    end('done', body);
  } else if (prompt.startsWith('!long')) {
    longTool(t, end, 'sleep 6', 'long step', Number(/^!long:(\d+)/.exec(prompt)?.[1] ?? TOOL_MS)); // `!long:100000` runs that many ms (ticket 347: the no-output hint)
  } else if (prompt.startsWith('!steps')) { // IDX-2068: six thoughts and six commands with no words between; the last command runs `!steps:<ms>`
    for (let k = 1; k <= 5; k++) {
      const id = `toolu_${randomUUID()}`;
      assistant([{ type: 'thinking', thinking: `Plan for part ${k}.\n\nDetail of part ${k}.`, signature: 'x' }, { type: 'tool_use', id, name: 'Bash', input: { command: `echo part-${k}` } }]);
      toolResult(id, `part-${k}`);
    }
    assistant([{ type: 'thinking', thinking: 'Plan for part 6.\n\nDetail of part 6.', signature: 'x' }]);
    longTool(t, end, 'echo part-6', 'last part', Number(/^!steps:(\d+)/.exec(prompt)?.[1] ?? TOOL_MS), '');
  } else if (prompt.startsWith('!thinkonly')) { // IDX-2068: a reply whose only work is one thought
    assistant([{ type: 'thinking', thinking: 'Weighing the two options.\n\nThe second one is safer.', signature: 'x' }]);
    t.timer = setTimeout(() => { assistant([{ type: 'text', text: 'Use the second one.' }]); end('done', 'Use the second one.'); }, Number(/^!thinkonly:(\d+)/.exec(prompt)?.[1] ?? TOOL_MS));
  } else if (prompt.startsWith('!silent')) {
    const id = `toolu_${randomUUID()}`;
    assistant([{ type: 'text', text: 'Looking first.' }, { type: 'tool_use', id, name: 'Bash', input: { command: 'ls', description: 'quick look' } }]);
    toolResult(id, 'ok');
    t.timer = setTimeout(() => { assistant([{ type: 'text', text: 'done after the silence' }]); end('done', 'done after the silence'); }, Number(/^!silent:(\d+)/.exec(prompt)?.[1] ?? TOOL_MS));
  } else if (prompt.startsWith('!agents')) {
    t.phase = 'tool';
    const ids = ['one', 'two', 'three'].map((n) => ({ n, id: `toolu_ag_${n}`, task: `ag-${n}` }));
    assistant([{ type: 'text', text: 'Starting three agents.' }, ...ids.map((a) => ({ type: 'tool_use', id: a.id, name: 'Agent', input: { description: `Agent ${a.n}`, subagent_type: 'Explore', prompt: 'look' } }))]);
    for (const a of ids) send({ type: 'system', subtype: 'task_started', task_id: a.task, tool_use_id: a.id, description: `Agent ${a.n}`, task_type: 'local_agent', subagent_type: 'Explore', is_backgrounded: false, uuid: randomUUID(), session_id: sessionId });
    setTimeout(() => { for (const a of ids) send({ type: 'system', subtype: 'task_progress', task_id: a.task, tool_use_id: a.id, description: `Agent ${a.n}`, summary: `Checking part ${a.n}`, usage: { total_tokens: 1200, tool_uses: 1, duration_ms: 1000 }, uuid: randomUUID(), session_id: sessionId }); }, 1000);
    const finishOne = (a, ms) => setTimeout(() => {
      if (turn !== t) return;
      send({ type: 'system', subtype: 'task_notification', task_id: a.task, tool_use_id: a.id, status: 'completed', summary: `${a.n} done`, usage: { total_tokens: 2000, tool_uses: 2, duration_ms: ms }, uuid: randomUUID(), session_id: sessionId });
      toolResult(a.id, `${a.n} done`);
    }, ms);
    finishOne(ids[0], 3000); finishOne(ids[1], 6000); finishOne(ids[2], 9000);
    t.timer = setTimeout(() => { assistant([{ type: 'text', text: 'all three agents are done' }]); end('done', 'all three agents are done'); }, 9500);
  } else if (prompt.startsWith('!bg')) {
    const bg = { id: 'toolu_bgx', task: 'bgx' };
    assistant([{ type: 'text', text: 'Starting it in the background.' }, { type: 'tool_use', id: bg.id, name: 'Bash', input: { command: 'npm run dev', run_in_background: true } }]);
    send({ type: 'system', subtype: 'task_started', task_id: bg.task, tool_use_id: bg.id, description: 'npm run dev', task_type: 'local_bash', is_backgrounded: true, uuid: randomUUID(), session_id: sessionId });
    toolResult(bg.id, 'Command running in background');
    setTimeout(() => { send({ type: 'system', subtype: 'task_notification', task_id: bg.task, tool_use_id: bg.id, status: 'completed', summary: 'npm run dev finished', uuid: randomUUID(), session_id: sessionId }); log({ event: 'bg-done' }); }, Number(process.env.FAKE_BG_MS ?? 8000));
    assistant([{ type: 'text', text: 'It runs in the background.' }]);
    end('done', 'It runs in the background.');
  } else if (prompt.startsWith('!rahul')) {
    // IDX-391: the shape of Rahul's v0.1.33 chat 'I have few videos in here...': a thinking note, a long multi-command Bash with a
    // description that fails (exit 1, 28 lines), a call that never ran (tool_use_error), two background jobs (an upload and an ffmpeg
    // encode, only the upload reports progress), then a foreground encode that runs $FAKE_RAHUL_MS (default 40000).
    t.phase = 'tool';
    const script = ['set -e', 'cd ~/Movies/shoot', 'ls -la', 'for f in *.mov *.mp4; do', '  echo "== $f"', '  ffprobe -v error -show_entries stream=codec_name,width,height,r_frame_rate,duration -of default=nw=1 "$f"', 'done', 'du -sh . && df -h . | tail -1'].join('\n');
    const failOut = ['Exit code 1', ...Array.from({ length: 27 }, (_, i) => (i % 9 === 8 ? `ffprobe: clip_${i}.mov: Invalid data found when processing input` : `codec_name=h264 width=3840 height=2160 clip_${i}.mov`))].join('\n');
    const id1 = `toolu_${randomUUID()}`; const id2 = `toolu_${randomUUID()}`; const id3 = `toolu_${randomUUID()}`; const id4 = `toolu_${randomUUID()}`; const id5 = `toolu_${randomUUID()}`;
    assistant([{ type: 'thinking', thinking: 'The user has a few videos. I should list them, probe the specs, then upload and make proxies in parallel.', signature: 'x' }, { type: 'text', text: 'Let me look at what you have first.' }, { type: 'tool_use', id: id1, name: 'Bash', input: { command: script, description: 'List videos and probe their specs' } }]);
    const step = (ms, fn) => setTimeout(() => { if (turn === t) fn(); }, ms);
    step(1200, () => { toolResult(id1, failOut, true); assistant([{ type: 'tool_use', id: id2, name: 'Read', input: { file_path: '/nope', bogus: 1 } }]); });
    step(2200, () => { toolResult(id2, '<tool_use_error>InputValidationError: Read failed due to the following issue: An unexpected parameter `bogus` was provided</tool_use_error>', true);
      assistant([{ type: 'text', text: 'Both jobs can run at once: upload to the bucket and encode proxies.' }, { type: 'tool_use', id: id3, name: 'Bash', input: { command: 'nohup rclone copy ~/Movies/shoot remote:raw --progress > /tmp/upload.log 2>&1 &\necho started', description: 'Upload the raw files to the bucket', run_in_background: true } }, { type: 'tool_use', id: id4, name: 'Bash', input: { command: 'mkdir -p proxies && for f in *.mov; do ffmpeg -y -i "$f" -vf scale=1280:-2 -c:v libx264 -crf 28 "proxies/${f%.mov}.mp4"; done', description: 'Encode 720p proxies', run_in_background: true } }]);
      for (const [id, task, desc] of [[id3, 'bg-up', 'Upload the raw files to the bucket'], [id4, 'bg-enc', 'Encode 720p proxies']]) {
        send({ type: 'system', subtype: 'task_started', task_id: task, tool_use_id: id, description: desc, task_type: 'local_bash', is_backgrounded: true, uuid: randomUUID(), session_id: sessionId });
        toolResult(id, `Command running in background with ID: ${task}. Output is being written to: /tmp/${task}.output`);
      } });
    step(4200, () => send({ type: 'system', subtype: 'task_progress', task_id: 'bg-up', tool_use_id: id3, description: 'Upload the raw files to the bucket', summary: 'Transferred 1.2 GiB / 8.0 GiB, 15%, 31 MiB/s, ETA 3m40s', usage: { total_tokens: 0, tool_uses: 0, duration_ms: 2000 }, uuid: randomUUID(), session_id: sessionId }));
    step(5000, () => { assistant([{ type: 'text', text: 'Both jobs are running. Upload is about 15% of the first file; I will wait on the encode.' }, { type: 'tool_use', id: id5, name: 'Bash', input: { command: 'while pgrep -x ffmpeg >/dev/null; do sleep 2; done; ls -la proxies', description: 'Wait for the proxy encode to finish' } }]); t.toolId = id5; });
    t.timer = setTimeout(() => { toolResult(id5, 'proxies/clip_0.mp4\nproxies/clip_1.mp4'); send({ type: 'system', subtype: 'task_notification', task_id: 'bg-enc', tool_use_id: id4, status: 'completed', summary: 'Encode 720p proxies finished', uuid: randomUUID(), session_id: sessionId }); assistant([{ type: 'text', text: 'Proxies are ready. The upload is still running.' }]); end('done', 'Proxies are ready.'); }, Number(process.env.FAKE_RAHUL_MS ?? 40000));
  } else if (prompt.startsWith('!stream')) {
    t.phase = 'stream';
    // The reply is on screen while it is still being written, then finishes after STREAM_MS.
    setTimeout(() => { if (turn === t) assistant([{ type: 'text', text: 'a long wri' }]); }, 400);
    t.timer = setTimeout(() => { assistant([{ type: 'text', text: 'a long written reply' }]); end('done', 'a long written reply'); }, STREAM_MS);
  } else if (prompt.startsWith('!question')) {
    // IDX-1407: an AskUserQuestion card (one question, three options). Dismissed by a 'now' message exactly like an approval (cutNow, phase ask).
    t.phase = 'ask';
    const id = randomUUID();
    t.askId = id;
    const input = { questions: [{ question: 'Which images should I fix?', header: 'Images', multiSelect: false, options: [{ label: 'The unit PDFs (Recommended)', description: 'Add labelled diagrams to the four PDFs.' }, { label: 'A different project', description: 'Tell me which folder.' }, { label: 'Something said elsewhere', description: 'Tell me what was asked.' }] }] };
    waiting.set(id, (answer) => {
      waiting.delete(id);
      if (turn !== t) return;
      const answers = answer?.updatedInput?.answers ?? null;
      log({ event: 'asked', tool: 'AskUserQuestion', behavior: answer?.behavior ?? 'cancelled', answers });
      toolResult(`toolu_${id}`, answer?.behavior === 'allow' ? `answered: ${JSON.stringify(answers)}` : 'denied');
      for (const x of inbox.splice(0).filter((y) => y.priority !== 'later')) { replay({ uuid: x.uuid, message: x.message }); t.folded.push(text(x.message?.content)); }
      assistant([{ type: 'text', text: `question: ${answer?.behavior ?? 'cancelled'}; read ${t.folded.length} message(s)` }]);
      end('done', 'done');
    });
    assistant([{ type: 'tool_use', id: `toolu_${id}`, name: 'AskUserQuestion', input }]);
    send({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input, tool_use_id: `toolu_${id}` } });
  } else if (prompt.startsWith('!ask')) {
    t.phase = 'ask';
    const id = randomUUID();
    t.askId = id;
    waiting.set(id, (answer) => {
      waiting.delete(id);
      if (turn !== t) return;
      log({ event: 'asked', behavior: answer?.behavior ?? 'cancelled' });
      toolResult(`toolu_${id}`, answer?.behavior === 'allow' ? 'ran' : 'denied');
      for (const x of inbox.splice(0).filter((y) => y.priority !== 'later')) { replay({ uuid: x.uuid, message: x.message }); t.folded.push(text(x.message?.content)); }
      assistant([{ type: 'text', text: `asked: ${answer?.behavior ?? 'cancelled'}; read ${t.folded.length} message(s)` }]);
      end('done', 'done');
    });
    send({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: prompt.slice(4).trim() || 'sudo rm -rf /tmp/x' }, tool_use_id: `toolu_${id}` } });
  } else {
    const reply = `fake reply to: ${prompt.slice(0, 40)}`;
    assistant([{ type: 'text', text: reply }]);
    end('done', reply);
  }
}

/** One long foreground shell command. When it ends: 'now' messages cut the turn there (nothing killed); 'next' ones are read in this turn. */
function longTool(t, end, command, description, ms, say = 'Running the long step.') {
  t.phase = 'tool'; t.toolId = `toolu_${randomUUID()}`; t.dueAt = Date.now() + ms; t.description = description;
  assistant([...(say ? [{ type: 'text', text: say }] : []), { type: 'tool_use', id: t.toolId, name: 'Bash', input: { command, description } }]);
  t.timer = setTimeout(() => {
    toolResult(t.toolId, 'long step done'); log({ event: 'tool', how: 'finished' });
    const cut = inbox.findIndex((x) => x.priority === 'now');
    if (cut >= 0) { end('cut'); return; }
    for (const x of inbox.splice(0).filter((y) => y.priority !== 'later')) { replay({ uuid: x.uuid, message: x.message }); t.folded.push(text(x.message?.content)); }
    assistant([{ type: 'text', text: `done; read ${t.folded.length} message(s) mid-turn` }]);
    end('done', 'done');
  }, ms);
}

/**
 * IDX-739: one long shell command; a message sent meanwhile is read at its end (replayed, in this turn) and the agent writes NO reply text after it.
 * Then the turn would end: the Stop hook runs. A block makes the agent answer (once more through Stop with stop_hook_active), as the CLI does.
 */
function midrunTool(t, end, ms, replies = false) {
  t.phase = 'tool'; t.toolId = `toolu_${randomUUID()}`; t.dueAt = Date.now() + ms;
  let last = 'Running the long step.';
  assistant([{ type: 'text', text: last }, { type: 'tool_use', id: t.toolId, name: 'Bash', input: { command: 'sleep 3', description: 'long step' } }]);
  t.timer = setTimeout(async () => {
    toolResult(t.toolId, 'long step done'); log({ event: 'tool', how: 'finished' });
    for (const x of inbox.splice(0).filter((y) => y.priority !== 'later')) { replay({ uuid: x.uuid, message: x.message }); t.folded.push(text(x.message?.content)); }
    if (replies) { last = 'Yes, it is green.'; assistant([{ type: 'text', text: last }]); }
    t.phase = 'stop';
    const first = await hookCall('Stop', undefined, { stop_hook_active: false, last_assistant_message: last });
    const block = first.find((o) => o?.decision === 'block');
    log({ event: 'stop', blocked: !!block, reason: block?.reason ?? null, hooks: first.length });
    if (turn !== t) return;
    if (block) {
      last = `Answering: ${String(block.reason).split('\n').slice(1).join(' ').replace(/^>\s*/, '')}`;
      assistant([{ type: 'text', text: last }]);
      const again = await hookCall('Stop', undefined, { stop_hook_active: true, last_assistant_message: last });
      log({ event: 'stop-again', blocked: again.some((o) => o?.decision === 'block') });
      if (turn !== t) return;
    }
    end('done', last);
  }, ms);
}

/** IDX-689: Send now from the person while a shell command runs: the command goes to the background (still running) and the message is read now. */
function backgroundTool(t) {
  clearTimeout(t.timer);
  const task = `bg-${t.toolId.slice(-8)}`;
  send({ type: 'system', subtype: 'task_started', task_id: task, tool_use_id: t.toolId, description: t.description ?? 'long step', task_type: 'local_bash', is_backgrounded: true, uuid: randomUUID(), session_id: sessionId });
  toolResult(t.toolId, `Command was moved to the background with ID: ${task}. It keeps running; you will be told when it finishes.`);
  log({ event: 'now', phase: 'tool', backgrounded: true });
  log({ event: 'tool', how: 'backgrounded' });
  const left = Math.max(500, (t.dueAt ?? Date.now()) - Date.now());
  setTimeout(() => { send({ type: 'system', subtype: 'task_notification', task_id: task, tool_use_id: t.toolId, status: 'completed', summary: 'long step done', uuid: randomUUID(), session_id: sessionId }); log({ event: 'bg-done', task }); }, left);
  for (const x of inbox.splice(0).filter((y) => y.priority !== 'later')) { replay({ uuid: x.uuid, message: x.message }); t.folded.push(text(x.message?.content)); }
  assistant([{ type: 'text', text: `moved the step to the background; read ${t.folded.length} message(s) now` }]);
  t.finish('done', 'answered');
}

/** The turn is over: run whatever is waiting as the next turn(s); idle when nothing is. */
function next() {
  const m = inbox.shift();
  if (m) { startTurn({ uuid: m.uuid, message: m.message }); return; }
  state('idle');
}

/** A message with priority 'now' arrived while a turn runs. */
function cutNow() {
  const t = turn;
  if (!t) return;
  if (t.phase === 'tool' && t.dueAt !== undefined && inbox.some((x) => x.priority === 'now' && x.human)) { backgroundTool(t); return; } // IDX-689
  if (t.phase === 'tool') { log({ event: 'now', phase: 'tool', waitsForTool: true }); return; } // lets the running tool finish, then cuts (see above)
  if (t.phase === 'stream') { assistant([{ type: 'text', text: 'a long wri' }]); log({ event: 'now', phase: 'stream', cut: true }); t.finish('cut'); return; }
  if (t.phase === 'ask') {
    // The pending approval is dismissed (never approved): the CLI cancels the control request and answers the tool call as aborted.
    send({ type: 'control_cancel_request', request_id: t.askId });
    waiting.delete(t.askId);
    toolResult(`toolu_${t.askId}`, 'Tool permission request aborted', true);
    log({ event: 'now', phase: 'ask', dismissed: true });
    t.finish('cut');
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.type === 'control_response') { waiting.get(m.response?.request_id)?.(m.response?.response ?? {}); return; }
  if (m.type === 'control_request') {
    const sub = m.request?.subtype;
    if (sub === 'interrupt') {
      log({ event: 'interrupt', phase: turn?.phase ?? null });
      if (turn?.phase === 'tool') { toolResult(turn.toolId, '[Request interrupted by user for tool use]', true); log({ event: 'tool', how: 'killed' }); }
      if (turn?.phase === 'ask') { send({ type: 'control_cancel_request', request_id: turn.askId }); waiting.delete(turn.askId); }
      turn?.finish('interrupted');
    }
    // cancel_async_message (the X on a queued message): withdrawn only while the CLI has not read it.
    if (sub === 'cancel_async_message') {
      const at = inbox.findIndex((x) => x.uuid === m.request.message_uuid);
      if (at >= 0) inbox.splice(at, 1);
      log({ event: 'cancel', uuid: m.request.message_uuid, cancelled: at >= 0 });
      send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { cancelled: at >= 0 } } });
      return;
    }
    if (sub === 'initialize') { hookReg = m.request.hooks ?? {}; log({ event: 'hooks', events: Object.keys(hookReg) }); }
    const response = sub === 'initialize'
      ? { commands: [], agents: [], output_style: 'default', available_output_styles: ['default'], models: [{ value: 'default', displayName: 'Default', description: 'Fake' }], account: { email: 'fake@example.invalid', subscriptionType: 'max' } }
      : {};
    send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
    return;
  }
  if (m.type !== 'user') return;
  const priority = m.priority ?? 'next';
  // IDX-1626: the pictures this ONE message carries (base64 length of each), and a refusal of the old joined shape (two messages with a bare `---` line).
  const pics = (Array.isArray(m.message?.content) ? m.message.content : []).filter((b) => b?.type === 'image').map((b) => String(b.source?.data ?? '').length);
  if (/(^|\n)---(\n|$)/.test(text(m.message?.content))) { log({ event: 'merged', uuid: m.uuid, text: text(m.message?.content).slice(0, 120) }); }
  log({ event: 'user', uuid: m.uuid, priority: m.priority ?? null, origin: m.origin?.kind ?? null, text: text(m.message?.content).slice(0, 60), pics, turnRunning: !!turn });
  if (!turn) { startTurn(m); return; }
  inbox.push({ uuid: m.uuid, priority, message: m.message, human: m.origin?.kind === 'human' });
  if (priority === 'now') cutNow();
}).on('close', () => { log({ event: 'eof' }); process.exit(0); });
process.on('SIGTERM', () => { log({ event: 'sigterm' }); process.exit(143); });
