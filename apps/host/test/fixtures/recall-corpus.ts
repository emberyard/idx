import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';

/**
 * IDX-920: a small SYNTHETIC corpus of chat stores, one home folder with every CLI's layout (Claude Code incl. a sub-agent, Codex, Gemini
 * `.json` and `.jsonl`, Grok with summary.json, Cursor transcripts, Antigravity's summary database). Every word here is made up for the
 * test: real chats are never committed. `QUERIES` is the fixed set of 20 loose questions the search must keep answering.
 */

export const FAKE_KEY = `sk-ant-api03-${'Zx9'.repeat(12)}`;
export const T0 = Date.parse('2026-09-03T10:00:00Z');
const at = (days: number, mins = 0): string => new Date(T0 + days * 86_400_000 + mins * 60_000).toISOString();

const put = (p: string, text: string): void => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, text); };
const jl = (rows: unknown[]): string => `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`;

export const claudeFolder = (cwd: string): string => cwd.replace(/[^A-Za-z0-9]/g, '-');

export function claudeChat(home: string, o: { id: string; cwd: string; day: number; turns: Array<[string, string]>; title?: string; custom?: string; entrypoint?: string; sub?: { agentId: string; turns: Array<[string, string]> } }): string {
  const dir = join(home, '.claude', 'projects', claudeFolder(o.cwd));
  const rows: unknown[] = [{ type: 'file-history-snapshot', messageId: 'x', snapshot: {} }];
  o.turns.forEach(([u, a], i) => {
    rows.push({ type: 'user', sessionId: o.id, cwd: o.cwd, entrypoint: o.entrypoint ?? 'cli', isSidechain: false, timestamp: at(o.day, i * 2), message: { role: 'user', content: u } });
    rows.push({ type: 'assistant', sessionId: o.id, cwd: o.cwd, entrypoint: o.entrypoint ?? 'cli', isSidechain: false, timestamp: at(o.day, i * 2 + 1), message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'secret plan words zebra' }, { type: 'text', text: a }, { type: 'tool_use', id: `t${i}`, name: 'Bash', input: { command: 'ls tooloutputword' } }] } });
    rows.push({ type: 'user', sessionId: o.id, cwd: o.cwd, isSidechain: false, timestamp: at(o.day, i * 2 + 1), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: 'tooloutputword listing' }] } });
  });
  if (o.title) rows.push({ type: 'ai-title', aiTitle: o.title, sessionId: o.id });
  if (o.custom) rows.push({ type: 'custom-title', customTitle: o.custom, sessionId: o.id });
  rows.push({ type: 'user', isMeta: true, sessionId: o.id, cwd: o.cwd, timestamp: at(o.day, 50), message: { role: 'user', content: '<system-reminder>injected reminder metaword</system-reminder>' } });
  const file = join(dir, `${o.id}.jsonl`);
  put(file, jl(rows));
  if (o.sub) {
    const sub: unknown[] = [];
    o.sub.turns.forEach(([u, a], i) => {
      sub.push({ type: 'user', isSidechain: true, agentId: o.sub!.agentId, sessionId: o.id, cwd: o.cwd, timestamp: at(o.day, 60 + i), message: { role: 'user', content: u } });
      sub.push({ type: 'assistant', isSidechain: true, agentId: o.sub!.agentId, sessionId: o.id, cwd: o.cwd, timestamp: at(o.day, 61 + i), message: { role: 'assistant', content: [{ type: 'text', text: a }] } });
    });
    put(join(dir, o.id, 'subagents', `agent-${o.sub.agentId}.jsonl`), jl(sub));
  }
  return file;
}

export function codexChat(home: string, o: { id: string; cwd: string; day: number; turns: Array<[string, string]>; exec?: boolean }): string {
  const d = new Date(T0 + o.day * 86_400_000);
  const dir = join(home, '.codex', 'sessions', String(d.getUTCFullYear()), String(d.getUTCMonth() + 1).padStart(2, '0'), String(d.getUTCDate()).padStart(2, '0'));
  const rows: unknown[] = [{ timestamp: at(o.day), type: 'session_meta', payload: { id: o.id, timestamp: at(o.day), cwd: o.cwd, originator: o.exec ? 'codex_exec' : 'codex-tui', source: o.exec ? 'exec' : 'cli' } }];
  o.turns.forEach(([u, a], i) => {
    rows.push({ timestamp: at(o.day, i), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `<environment_context>cwd envword</environment_context>` }] } });
    rows.push({ timestamp: at(o.day, i), type: 'event_msg', payload: { type: 'user_message', message: u } });
    rows.push({ timestamp: at(o.day, i), type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: '{"cmd":"tooloutputword"}' } });
    rows.push({ timestamp: at(o.day, i), type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: a }] } });
  });
  const file = join(dir, `rollout-${at(o.day).slice(0, 19).replace(/:/g, '-')}-${o.id}.jsonl`);
  put(file, jl(rows));
  return file;
}

export function geminiChat(home: string, o: { id: string; cwd: string; slug: string; day: number; turns: Array<[string, string]>; legacy?: boolean }): string {
  const dir = join(home, '.gemini', 'tmp', o.slug);
  put(join(dir, '.project_root'), `${o.cwd}\n`);
  const msgs = o.turns.flatMap(([u, a], i) => [{ id: `${o.id}-u${i}`, type: 'user', content: [{ text: u }], timestamp: at(o.day, i) }, { id: `${o.id}-g${i}`, type: 'gemini', content: a, timestamp: at(o.day, i) }]);
  if (o.legacy) {
    const file = join(dir, 'chats', `session-${o.id}.json`);
    put(file, JSON.stringify({ sessionId: o.id, startTime: at(o.day), messages: msgs }, null, 2));
    return file;
  }
  const file = join(dir, 'chats', `session-${o.id}.jsonl`);
  put(file, jl([{ sessionId: o.id, startTime: at(o.day), messages: [] }, ...msgs]));
  return file;
}

export function grokChat(home: string, o: { id: string; cwd: string; day: number; turns: Array<[string, string]>; title?: string }): string {
  const dir = join(home, '.grok', 'sessions', encodeURIComponent(o.cwd), o.id);
  const rows: unknown[] = [{ type: 'system', content: 'You are Grok systemword' }];
  o.turns.forEach(([u, a]) => {
    rows.push({ type: 'user', content: [{ type: 'text', text: u }] });
    rows.push({ type: 'user', content: [{ type: 'text', text: 'synthetic nudge syntheticword' }], synthetic_reason: 'nudge' });
    rows.push({ type: 'assistant', content: a, tool_calls: [] });
    rows.push({ type: 'tool_result', tool_call_id: 'x', content: 'tooloutputword' });
  });
  put(join(dir, 'chat_history.jsonl'), jl(rows));
  put(join(dir, 'summary.json'), JSON.stringify({ generated_title: o.title ?? '', created_at: at(o.day), info: { id: o.id, cwd: o.cwd } }));
  return join(dir, 'chat_history.jsonl');
}

export function cursorChat(home: string, o: { id: string; slug: string; turns: Array<[string, string]> }): string {
  const rows = o.turns.flatMap(([u, a]) => [
    { role: 'user', message: { content: [{ type: 'text', text: `<timestamp>now</timestamp>\n<user_query>\n${u}\n</user_query>` }] } },
    { role: 'assistant', message: { content: [{ type: 'text', text: a }, { type: 'tool_use', name: 'Shell', input: { command: 'tooloutputword' } }] } },
  ]);
  const file = join(home, '.cursor', 'projects', o.slug, 'agent-transcripts', o.id, `${o.id}.jsonl`);
  put(file, jl(rows));
  return file;
}

export function agySummaries(home: string, rows: Array<{ id: string; title: string; preview: string; cwd: string; day: number }>): void {
  const file = join(home, '.gemini', 'antigravity-cli', 'conversation_summaries.db');
  mkdirSync(join(file, '..'), { recursive: true });
  const db = new Database(file);
  db.exec('CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, preview TEXT, step_count INTEGER, last_modified_time TEXT, workspace_uris TEXT, parent_conversation_id TEXT, nesting_depth INTEGER)');
  for (const r of rows) db.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, 3, ?, ?, NULL, 0)').run(r.id, r.title, r.preview, at(r.day).replace('T', ' ').slice(0, 19), JSON.stringify([pathToFileURL(r.cwd).href]));
  db.close();
}

/** Builds the whole corpus in `home`. Returns the files that tests append to. */
export function buildCorpus(home: string): { pkillChat: string; geminiRewind: string } {
  const pkillChat = claudeChat(home, {
    id: 'c-pkill', cwd: '/work/idx', day: 26, title: 'Agent killed the running app',
    turns: [['An agent ran pkill node and killed my running app and the runners. Add a rule: never a loose pkill, kill by exact PID only.', 'Added the rule to the working rules: agents kill only by exact PID or path.']],
    sub: { agentId: 'a1', turns: [['Audit scripts for pkill usage', 'Found two scripts that call pkill node; replaced them with exact PID kills.']] },
  });
  claudeChat(home, { id: 'c-food', cwd: '/work/fitness', day: 0, title: 'Lunch calories', turns: [['Logged lunch: two rotis, a bowl of raita and dal. I weighed the rotis at 45 g each. Estimate calories and protein.', 'Two rotis at 45 g are about 240 kcal; the raita adds 90 kcal; protein is about 14 g.']] });
  claudeChat(home, { id: 'c-goa', cwd: '/work/personal', day: 10, turns: [['Plan the trip to Goa in December: flights from Delhi and a villa near Anjuna for four people.', 'Here is a plan with two flight options and three villas near Anjuna beach.']] });
  claudeChat(home, { id: 'c-electron', cwd: '/work/idx', day: 12, title: 'SIGTRAP after update', turns: [['Why does the Electron app crash with SIGTRAP right after the auto update installs?', 'The updater quit-and-install contract was reverted; restore quitAndInstall(true, true).']] });
  claudeChat(home, { id: 'c-tax', cwd: '/work/personal', day: 14, custom: 'Tax filing FY26', turns: [['Which ITR form do I need with capital gains from mutual funds and a salary?', 'ITR-2 covers salary plus capital gains from mutual funds.']] });
  claudeChat(home, { id: 'c-rename', cwd: '/work/idx', day: 16, turns: [['Rename the product across the docs and the website, keep old links working.', 'Renamed in 42 docs pages; redirects keep old links working.']] });
  claudeChat(home, { id: 'c-tailscale', cwd: '/work/ops', day: 18, turns: [['Set up Tailscale so my phone can reach the Mac host when I am away.', 'Tailscale is up; the phone reaches the host on its tailnet address.']] });
  claudeChat(home, { id: 'c-secret', cwd: '/work/ops', day: 20, turns: [[`The deploy script needs my key ${FAKE_KEY} and password: hunter2hunter2 to push.`, 'Do not paste keys in chat; I moved the deploy key to the keychain.']] });
  claudeChat(home, { id: 'c-headless', cwd: '/work/idx', day: 27, entrypoint: 'sdk-cli', turns: [['Headless check: list pkill calls in scripts', 'pkill appears in one script.']] });
  codexChat(home, { id: 'x-image', cwd: '/work/image-editor', day: -180, turns: [['Build a small image editing app that calls the Gemini image model for background removal.', 'Scaffolded a Vite app with an upload box and a Gemini call that removes the background.']] });
  codexChat(home, { id: 'x-postgres', cwd: '/work/db', day: 22, exec: true, turns: [['Migrate the postgres database from version 14 to 16 with pg_upgrade.', 'Ran pg_upgrade --link; all checks passed on 16.']] });
  codexChat(home, { id: 'x-ffmpeg', cwd: '/work/video', day: 24, turns: [['Speed up the ffmpeg encode with VideoToolbox hardware acceleration on the Mac.', 'Use -c:v h264_videotoolbox; encode time dropped from 9 to 2 minutes.']] });
  geminiChat(home, { id: 'g-bakery', cwd: '/work/leads', slug: 'leads', day: -60, turns: [['Make a one-page website for Sunrise Bakery, a lead from Pune, with menu and order button.', 'Here is a one-page site with the menu, photos and a WhatsApp order button.']] });
  geminiChat(home, { id: 'g-okr', cwd: '/work/team', slug: 'team', day: -30, legacy: true, turns: [['Explain the difference between OKRs and KPIs for my team.', 'OKRs set direction for a quarter; KPIs measure health all the time.']] });
  const geminiRewind = geminiChat(home, { id: 'g-monsoon', cwd: '/work/poems', slug: 'poems', day: 5, turns: [['Write a haiku about the first rain', 'Clouds gather softly...']] });
  for (let i = 0; i < 5; i++) {
    grokChat(home, { id: `k-gpu-${i}`, cwd: '/work/video-rating', day: 50 + i, title: '', turns: [[`Status check on the character swap GPU job, run ${100 + i}`, `Job ${100 + i} is at ${20 * i}% on the GPU; no errors.`]] });
  }
  grokChat(home, { id: 'k-dentist', cwd: '/work/outreach', day: 30, title: 'Dentist cold email', turns: [['Draft a cold email to a dentist clinic about missed calls after hours.', 'Subject: Missed calls after 7 pm? Here is a short email.']] });
  grokChat(home, { id: 'k-servers', cwd: '/work/infra', day: 31, turns: [['Compare Hetzner and OVH dedicated servers for GPU rental by price and stock.', 'OVH has more GPU stock; Hetzner is cheaper per hour for the smaller cards.']] });
  cursorChat(home, { id: '11111111-1111-4111-8111-111111111111', slug: 'work-shop', turns: [['Fix the checkout total rounding: 10.005 shows as 10.00.', 'Switched totals to integer cents; 10.005 now rounds to 10.01.']] });
  cursorChat(home, { id: '22222222-2222-4222-8222-222222222222', slug: 'work-api', turns: [['Write a Dockerfile for the FastAPI service with uvicorn and a slim base image.', 'Here is a multi-stage Dockerfile on python slim running uvicorn.']] });
  agySummaries(home, [{ id: 'agy-hero', title: 'Landing page hero animation', preview: 'Make the hero headline fade in and the button pulse once.', cwd: '/work/site', day: 33 }]);
  return { pkillChat, geminiRewind };
}

/** Appends one more turn to a Claude chat file (the "file grew" case). */
export function appendClaudeTurn(file: string, id: string, cwd: string, u: string, a: string): void {
  appendFileSync(file, jl([
    { type: 'user', sessionId: id, cwd, isSidechain: false, timestamp: at(40), message: { role: 'user', content: u } },
    { type: 'assistant', sessionId: id, cwd, isSidechain: false, timestamp: at(40, 1), message: { role: 'assistant', content: [{ type: 'text', text: a }] } },
  ]));
}

/** The fixed regression set: a loose question, the chat it means, and how high it must rank (1 = first). */
export const QUERIES: ReadonlyArray<{ q: string; want: string; within: number }> = [
  { q: 'the food chat where I weighed rotis and raita', want: 'c-food', within: 1 },
  { q: 'status check on the character swap GPU job', want: 'k-gpu-', within: 1 },
  { q: 'that image editing app with gemini I tried', want: 'x-image', within: 1 },
  { q: 'website build for a bakery lead', want: 'g-bakery', within: 1 },
  { q: 'an agent ran pkill and killed my running app', want: 'c-pkill', within: 1 },
  { q: 'rounding bug in checkout', want: '11111111-1111-4111-8111-111111111111', within: 1 },
  { q: 'hero animation on the landing page', want: 'agy-hero', within: 1 },
  { q: 'goa trip with a villa', want: 'c-goa', within: 1 },
  { q: 'postgres upgrade to 16', want: 'x-postgres', within: 1 },
  { q: 'okr vs kpi explanation', want: 'g-okr', within: 1 },
  { q: 'cold email for a dentist', want: 'k-dentist', within: 1 },
  { q: 'electron crash after the update', want: 'c-electron', within: 1 },
  { q: 'income tax return with capital gains', want: 'c-tax', within: 1 },
  { q: 'dockerfile for fastapi', want: '22222222-2222-4222-8222-222222222222', within: 1 },
  { q: 'hardware video encoding on mac', want: 'x-ffmpeg', within: 1 },
  { q: 'cheaper gpu servers comparison', want: 'k-servers', within: 2 },
  { q: 'rename across the docs and website', want: 'c-rename', within: 1 },
  { q: 'phone reach the mac when away', want: 'c-tailscale', within: 1 },
  { q: 'deploy script key', want: 'c-secret', within: 1 },
  { q: 'protein in my lunch', want: 'c-food', within: 1 },
];
