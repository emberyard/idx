// IDX-1593: one realistic "heavy" data set for the live sweeps (explore-sweep.mjs heavy, heavy-timing.mjs).
// An earlier heavy seed made 3,000 chats with NO messages; the host's empty-chat clean-up archived 2,981 of them at start, so nothing was measured at size.
// Every chat here has stored messages (the clean-up only touches chats with none), over a spread like a real person's:
//   60 projects, 3,000 chats created over 12 months; most 6-40 messages, 50 with 500+, 5 with 5,000+ (tool calls, sub-agent rows, usage and worked rows);
//   40 working, 12 waiting, some pinned, 40 put away; 750,000 usage_messages rows over 12 months; 200 work items; 30 asks; 20 leftover job records.
// Hand-made data only: no real chat, path or name. Deterministic (seeded), so two runs compare.

export const HEAVY = {
  chats: 3000, usageRows: 750_000, workItems: 200, asks: 30, leftoverJobs: 20, helpers: 40, workers: 25,
  hugeChats: 5, hugeMessages: 5200, bigChats: 50, bigMin: 500, bigSpan: 400,
  working: 40, waiting: 12, pinned: 25, putAway: 40, yearDays: 365,
};
const DAY = 86_400_000;

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const localDay = (ts) => { const d = new Date(ts); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
export const chatIdOf = (i) => `00000000-0000-4000-8000-${String(100000 + i).padStart(12, '0')}`;

/** A prepared insert that fills only the columns the table has (checked once). */
function inserter(db) {
  const cache = new Map();
  return (table, row) => {
    let s = cache.get(table);
    if (!s) { const have = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name); s = { have, stmt: new Map() }; cache.set(table, s); }
    const names = s.have.filter((n) => n in row);
    const key = names.join(',');
    let st = s.stmt.get(key);
    if (!st) { st = db.prepare(`INSERT OR REPLACE INTO ${table} (${key}) VALUES (${names.map(() => '?').join(',')})`); s.stmt.set(key, st); }
    st.run(...names.map((n) => (typeof row[n] === 'object' && row[n] !== null ? JSON.stringify(row[n]) : row[n])));
  };
}

/**
 * @param db an open DatabaseSync on the scratch idx.db (projects already created through the host)
 * @param {{ projects: Array<{id: string, path: string, name: string}>, dir: string, now: number, titles: (i: number) => string }} o
 * @returns {{ chatIds: string[], bigId: string, hugeId: string, leadId: string, counts: Record<string, number> }}
 */
export function seedHeavy(db, o) {
  const H = HEAVY; const { projects, now } = o;
  const R = rng(1593); const insert = inserter(db);
  const chatIds = []; const msgCount = new Map();
  const model = ['model-a', 'model-b', 'model-c'];
  let totalMessages = 0;

  const messagesFor = (sid, n, start, end, userWords) => {
    const step = Math.max(1, Math.floor((end - start) / (n + 1))); let ts = start; let turn = 0;
    for (let k = 0; k < n; k++) {
      ts += step;
      const id = `${sid}-m${k}`;
      if (k % 4 === 0) { insert('messages', { id, session_id: sid, role: 'user', parts: [{ type: 'text', text: k % 40 === 0 ? `${userWords} ${'x'.repeat(240)}` : `${userWords} step ${k}: please continue with the next change` }], ts }); }
      else if (k % 4 === 1) {
        insert('messages', { id, session_id: sid, role: 'assistant', ts, parts: [
          { type: 'tool_use', id: `t${k}`, name: k % 8 === 1 ? 'Bash' : 'Read', input: k % 8 === 1 ? { command: `pnpm test --filter pkg-${k}` } : { file_path: `src/file-${k % 97}.ts` } },
          { type: 'tool_result', id: `t${k}`, output: Array.from({ length: k % 12 === 1 ? 30 : 4 }, (_, i) => `line ${i} ok`).join('\n'), isError: k % 61 === 1 }] });
      } else if (k % 4 === 2 && k % 16 === 2) {
        insert('messages', { id, session_id: sid, role: 'assistant', ts, parts: [{ type: 'task', taskId: `${sid.slice(-6)}-${k}`, taskType: 'local_agent', subagentType: 'Explore', description: `Look into part ${k}`, status: 'completed', background: false, startedAt: ts - 20_000, endedAt: ts, tokens: 12_000 + k, toolUses: 6, durationMs: 20_000, summary: 'Found it; nothing else to change.' }] });
      } else {
        turn++;
        insert('messages', { id, session_id: sid, role: 'assistant', ts, parts: [
          { type: 'text', text: `Update ${k}: ` + 'The change is made and the tests that cover it pass. '.repeat(k % 6 + 1) + (k % 11 === 3 ? '\n\n| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |' : '') },
          { type: 'worked', durationMs: 20_000 + (k % 9) * 5000, toolCount: 3 + (k % 5), model: model[turn % 3] },
          { type: 'usage', inputTokens: 4000 + k, outputTokens: 300 + (k % 700), durationMs: 20_000, costUsd: null, totalCostUsd: null, totalTokens: 4300 + k, model: model[turn % 3] }] });
      }
    }
    msgCount.set(sid, n); totalMessages += n;
  };

  db.exec('BEGIN');
  // --- chats
  const hugeIdx = [10, 11, 12, 13, 14]; const bigIdx = Array.from({ length: H.bigChats }, (_, k) => 20 + k);
  const waitingIdx = new Set(Array.from({ length: H.waiting }, (_, k) => 100 + k * 7));
  const workingIdx = new Set(Array.from({ length: H.working }, (_, k) => 200 + k * 5));
  const pinnedIdx = new Set(Array.from({ length: H.pinned }, (_, k) => 400 + k * 11));
  const awayIdx = new Set(Array.from({ length: H.putAway }, (_, k) => 700 + k * 13));
  for (let i = 0; i < H.chats; i++) {
    const p = projects[Math.min(projects.length - 1, Math.floor(Math.pow(R(), 1.5) * projects.length))];
    const id = chatIdOf(i);
    // created over 12 months, newest first by index (more recent chats are more numerous)
    const created = now - Math.round(H.yearDays * DAY * Math.pow((i + 0.5) / H.chats, 1.4)) - 120_000;
    const live = waitingIdx.has(i) || workingIdx.has(i);
    const lastEvent = live ? now - Math.round(R() * 120_000) : Math.min(now - 90_000, created + Math.round(R() * 3 * DAY));
    const n = hugeIdx.includes(i) ? H.hugeMessages + Math.floor(R() * 300) : bigIdx.includes(i) ? H.bigMin + Math.floor(R() * H.bigSpan) : 6 + Math.floor(Math.pow(R(), 2) * 35);
    const title = o.titles(i);
    insert('sessions', { id, project_id: p.id, profile_id: 'personal', kind: 'claude', title, status: waitingIdx.has(i) ? 'needs_you' : workingIdx.has(i) ? 'working' : i % 211 === 5 ? 'error' : 'idle', created_at: created, updated_at: lastEvent, last_event_at: lastEvent, pinned: pinnedIdx.has(i) || i < 3 ? 1 : 0, archived: 0, last_error: i % 211 === 5 ? 'The agent stopped: 429 rate limited' : null });
    messagesFor(id, n, created, Math.max(created + n * 1000, lastEvent), title.slice(0, 60));
    chatIds.push(id);
    if (awayIdx.has(i)) insert('chat_snoozes', { session_id: id, project_id: p.id, wake_at: i % 3 === 0 ? null : now + (1 + (i % 9)) * 3_600_000, since: now - 3_600_000 });
  }
  const bigId = chatIds[bigIdx[0]]; const hugeId = chatIds[hugeIdx[0]];

  // --- jobs (20 leftovers: 12 still marked running with a pid that no longer exists, 8 ended), helpers, a Team Lead with workers, a chat copy
  for (let j = 0; j < H.leftoverJobs; j++) insert('background_jobs', { id: `job-${j}`, session_id: j % 2 ? bigId : chatIds[bigIdx[1]], message_id: `${bigId}-m${(j * 4 + 1) % 400}`, pid: 990000 + j, command: j % 9 === 0 ? `node scripts/${'very-long-script-name-'.repeat(8)}.mjs --watch` : `pnpm dev --filter app-${j}`, cwd: projects[0].path, started_at: now - j * 3_600_000, status: j < 12 ? 'running' : 'ended', ended_at: j < 12 ? null : now - j * 1_800_000, end_reason: j < 12 ? null : 'exit 0', last_output: `ready in ${j} ms` });
  for (let h = 0; h < H.helpers; h++) {
    const cid = `00000000-0000-4000-8000-${String(900000 + h).padStart(12, '0')}`;
    insert('sessions', { id: cid, project_id: projects[0].id, profile_id: 'personal', kind: 'claude', title: `Helper ${h}: check the migration notes`, status: 'idle', created_at: now - 5 * DAY, updated_at: now - DAY, last_event_at: now - DAY, pinned: 0, archived: 0 });
    messagesFor(cid, 4, now - 5 * DAY, now - DAY, 'Check');
    insert('orch_children', { child_id: `child-${h}`, main_id: bigId, session_id: cid, task: `Check item ${h}: ${'a long task description '.repeat(h % 5 + 1)}`, cli: 'claude', profile_id: 'personal', created_at: now - h * 90_000, started_at: now - h * 90_000, finished_at: now - h * 60_000, stopped: 0, result_json: JSON.stringify({ summary: 'ok' }) });
  }
  const leadId = `00000000-0000-4000-8000-${String(800000).padStart(12, '0')}`;
  insert('sessions', { id: leadId, project_id: projects[0].id, profile_id: 'personal', kind: 'claude', title: 'Team Lead', status: 'idle', created_at: now - 9 * DAY, updated_at: now - 3_600_000, last_event_at: now - 3_600_000, pinned: 0, archived: 0 });
  messagesFor(leadId, 30, now - 9 * DAY, now - 3_600_000, 'Lead');
  insert('master_chats', { project_id: projects[0].id, session_id: leadId, created_at: now - 9 * DAY });
  for (let k = 0; k < H.workers; k++) {
    const cid = `00000000-0000-4000-8000-${String(700000 + k).padStart(12, '0')}`;
    insert('sessions', { id: cid, project_id: projects[0].id, profile_id: 'personal', kind: 'claude', title: `Worker ${k}: implement part ${k}`, status: 'idle', created_at: now - 3 * DAY, updated_at: now - 7_200_000, last_event_at: now - 7_200_000, pinned: 0, archived: 0 });
    messagesFor(cid, 8, now - 3 * DAY, now - 7_200_000, 'Worker');
    insert('orch_children', { child_id: `worker-${k}`, main_id: leadId, session_id: cid, task: `Worker task ${k}`, cli: 'claude', profile_id: 'personal', created_at: now - k * 80_000, started_at: now - k * 80_000, finished_at: now - k * 40_000, stopped: 0, result_json: null });
  }
  insert('chat_copies', { session_id: chatIds[3], project_id: projects[0].id, path: `${o.dir}/projects/copy/very-long-copy-folder-name`, branch: `feature/IDX-1593-${'very-long-branch-name-that-goes-on-'.repeat(3)}` });

  // --- work items (200) with owner chats, asks (30)
  for (let w = 0; w < H.workItems; w++) {
    insert('work_items', { id: `wi-${w}`, project_id: projects[w % Math.min(projects.length, 6)].id, title: `Work item ${w}: ${['billing', 'auth', 'search', 'mobile'][w % 4]} ${['bug', 'feature', 'cleanup'][w % 3]}`, closed: w % 4 === 0 ? 1 : 0, priority: ['high', 'normal', 'low'][w % 3], priority_by: 'person', ticket: w % 3 === 0 ? `IDX-${1000 + w}` : null, created_at: now - w * 120_000, updated_at: now - w * 60_000, closed_at: w % 4 === 0 ? now - w * 30_000 : null, created_by: 'person' });
    insert('work_item_chats', { work_item_id: `wi-${w}`, session_id: chatIds[w + 1], role: 'owner', added_at: now - w * 60_000 });
  }
  for (let a = 0; a < H.asks; a++) insert('asks', { id: `ask-${a}`, session_id: leadId, project_id: projects[0].id, message_id: `${leadId}-m${a}`, text: `Can you look at ${['the login flow', 'the billing job', 'the slow list'][a % 3]} (${a})?`, state: ['open', 'handed', 'answered', 'dropped'][a % 4], created_at: now - a * 3_600_000, updated_at: now - a * 1_800_000, last_asked_at: now - a * 3_600_000, repeat_count: 1 + (a % 3) });
  db.exec('COMMIT');

  // --- the usage ledger: 750,000 replies over 12 months (recent months heavier), several agents, most with a chat and project
  db.exec('BEGIN');
  const ins = db.prepare(`INSERT INTO usage_messages (dedupe_key, ts, day, agent, account_id, plan, model, in_tokens, out_tokens, cache_write_tokens, cache_read_tokens, source, chat_id, project_id, role, includes_helpers, est_micros, price_version, price_flag, first_seen_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const agents = ['claude', 'claude', 'claude', 'claude', 'claude', 'claude', 'claude', 'gemini', 'gemini', 'grok'];
  for (let r = 0; r < H.usageRows; r++) {
    const ts = now - Math.round(H.yearDays * DAY * Math.pow(R(), 1.6));
    const ci = Math.floor(R() * H.chats);
    const agent = agents[r % agents.length];
    ins.run(`seed:${r}`, ts, localDay(ts), agent, 'personal', 'Max', model[r % 3], 1000 + (r % 5000), 50 + (r % 900), r % 3 === 0 ? 2000 : null, r % 2 === 0 ? 30_000 : null, r % 20 === 0 ? 'file' : 'app', r % 20 === 0 ? null : chatIds[ci], projects[ci % projects.length].id, r % 9 === 0 ? 'helper' : 'main', 0, null, null, null, ts);
    if (r % 100_000 === 99_999) { db.exec('COMMIT'); db.exec('BEGIN'); }
  }
  db.exec('COMMIT');
  const counts = { projects: projects.length, chats: H.chats, messages: totalMessages, usageRows: H.usageRows, workItems: H.workItems, asks: H.asks, leftoverJobs: H.leftoverJobs, putAway: H.putAway, pinned: H.pinned };
  return { chatIds, bigId, hugeId, leadId, counts, msgCount };
}
