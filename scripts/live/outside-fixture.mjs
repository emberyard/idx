// IDX-716: hand-written CLI chat stores for one project folder, in the SHAPES each CLI writes (verified 31 Oct 2026 on
// Claude Code 2.1.295, Gemini CLI 0.65.0, Grok 1.0.70, cursor-agent 2026.10.22, agy 1.4.7; see research IDX-716/plan.md).
// Every word is made up for the test (codewords like PELICAN-77); nothing is copied from a real transcript. Used by the host
// unit test (apps/host/test/outside-chats.test.ts) and the live check (scripts/live/outside-check.mjs), always under a scratch HOME.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, utimesSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const Database = createRequire(join(here, '../../apps/host/package.json'))('better-sqlite3');

export const IDS = {
  claude: '11111111-1111-4111-8111-111111111111',
  gemini: '22222222-2222-4222-8222-222222222222',
  grok: '33333333-3333-4333-8333-333333333333',
  cursor: '44444444-4444-4444-8444-444444444444',
  cursorNoTranscript: '45454545-4545-4545-8545-454545454545',
  agy: '55555555-5555-4555-8555-555555555555',
  agyOtherFolder: '56565656-5656-4656-8656-565656565656',
};

export const WORDS = {
  claude: 'PELICAN-77 ledger rounding',
  gemini: 'HERON-31 css grid gutter',
  grok: 'OSPREY-12 retry budget',
  cursor: 'KESTREL-58 migration order',
  agy: 'MARTIN-90 sitemap',
};

const jsonl = (rows) => `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`;
const put = (file, text, mtime) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  if (mtime) utimesSync(file, mtime / 1000, mtime / 1000);
};

/** Claude Code's projects folder name: every character other than a letter or digit becomes `-`. */
export const claudeDirName = (cwd) => cwd.replace(/[^a-zA-Z0-9]/g, '-');
export const cursorSlug = (cwd) => cwd.replace(/^\/+/, '').replace(/[^A-Za-z0-9]/g, '-');

/**
 * Writes one conversation per CLI for `cwd` under `home` (plus a Cursor chat with no transcript and an Antigravity one for
 * another folder). `base` = the newest time (ms); each CLI is an hour apart, Claude newest.
 */
export function writeOutsideFixture(home, cwd, base = Date.parse('2026-10-30T10:00:00Z')) {
  const t = (h) => base - h * 3_600_000;
  const iso = (ms) => new Date(ms).toISOString();

  // Claude Code: ~/.claude/projects/<dir>/<id>.jsonl, one JSON object per line, user / assistant entries chained by uuid.
  const c = IDS.claude;
  const common = { sessionId: c, cwd, version: '2.1.295', gitBranch: 'main', userType: 'external', isSidechain: false };
  put(join(home, '.claude', 'projects', claudeDirName(cwd), `${c}.jsonl`), jsonl([
    { ...common, type: 'user', uuid: 'c-u1', parentUuid: null, timestamp: iso(t(0) - 60_000), message: { role: 'user', content: `Fix the ${WORDS.claude} bug` } },
    { ...common, type: 'assistant', uuid: 'c-a1', parentUuid: 'c-u1', timestamp: iso(t(0) - 50_000), message: { id: 'msg_fixture_1', type: 'message', role: 'assistant', model: 'fixture-model', content: [{ type: 'text', text: 'Rounded half to even; the ledger balances now.' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } },
    { ...common, type: 'user', uuid: 'c-u2', parentUuid: 'c-a1', timestamp: iso(t(0) - 40_000), message: { role: 'user', content: 'Add a test for it' } },
    { ...common, type: 'assistant', uuid: 'c-a2', parentUuid: 'c-u2', timestamp: iso(t(0)), message: { id: 'msg_fixture_2', type: 'message', role: 'assistant', model: 'fixture-model', content: [{ type: 'text', text: 'Added ledger.test.ts.' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } },
  ]), t(0));

  // Gemini CLI: ~/.gemini/projects.json maps the path to a slug; tmp/<slug>/.project_root; chats/session-<ts>-<id8>.jsonl.
  const g = IDS.gemini;
  put(join(home, '.gemini', 'projects.json'), JSON.stringify({ projects: { [cwd]: 'fixture-proj' } }, null, 2));
  put(join(home, '.gemini', 'tmp', 'fixture-proj', '.project_root'), cwd);
  put(join(home, '.gemini', 'tmp', 'fixture-proj', 'chats', `session-2026-10-30T09-00-${g.slice(0, 8)}.jsonl`), jsonl([
    { sessionId: g, projectHash: createHash('sha256').update(cwd).digest('hex'), startTime: iso(t(1) - 60_000), lastUpdated: iso(t(1)), kind: 'main' },
    { id: 'g-u1', timestamp: iso(t(1) - 60_000), type: 'user', content: [{ text: `Why is the ${WORDS.gemini} off?` }] },
    { id: 'g-a1', timestamp: iso(t(1) - 30_000), type: 'gemini', content: 'The gap uses rem; switch it to the spacing token.', model: 'fixture-model' },
    { $set: { lastUpdated: iso(t(1)) } },
  ]), t(1));

  // Grok: ~/.grok/sessions/<encodeURIComponent(cwd)>/<id>/{summary.json, chat_history.jsonl}.
  const k = IDS.grok;
  const gdir = join(home, '.grok', 'sessions', encodeURIComponent(cwd), k);
  put(join(gdir, 'summary.json'), JSON.stringify({
    info: { id: k, cwd }, agent_id: 'fixture', session_summary: 'Retry budget review', created_at: iso(t(2) - 60_000), updated_at: iso(t(2)),
    num_messages: 4, num_chat_messages: 2, chat_format_version: 1, git_root_dir: cwd, last_active_at: iso(t(2)), generated_title: 'Retry budget for the uploader',
  }, null, 2));
  put(join(gdir, 'chat_history.jsonl'), jsonl([
    { type: 'system', content: 'fixture system prompt' },
    { type: 'user', content: '<user_info>fixture context</user_info>', synthetic_reason: 'context' },
    { type: 'user', prompt_index: 0, content: `<user_query>Set the ${WORDS.grok} to three tries</user_query>` },
    { type: 'assistant', content: 'Done: three tries with backoff.', tool_calls: [] },
  ]), t(2));

  // Cursor: ~/.cursor/chats/<md5(cwd)>/<id>/{meta.json, store.db}; readable transcript in projects/<slug>/agent-transcripts/<id>/<id>.jsonl.
  const cu = IDS.cursor;
  const cdir = join(home, '.cursor', 'chats', createHash('md5').update(cwd).digest('hex'));
  const cursorChat = (id, name, at, transcript) => {
    put(join(cdir, id, 'meta.json'), JSON.stringify({ schemaVersion: 1, createdAtMs: at - 60_000, hasConversation: true, updatedAtMs: at, cwd }));
    const db = new Database(join(cdir, id, 'store.db'));
    db.exec('CREATE TABLE blobs (id TEXT PRIMARY KEY, data BLOB); CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);');
    const meta = { agentId: id, latestRootBlobId: 'fixture-root', name, mode: 'default', isRunEverything: false, createdAt: at - 60_000, blobEncryptionKey: 'fixture-not-a-key' };
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('0', Buffer.from(JSON.stringify(meta)).toString('hex'));
    db.close();
    if (transcript) put(join(home, '.cursor', 'projects', cursorSlug(cwd), 'agent-transcripts', id, `${id}.jsonl`), jsonl(transcript), at);
  };
  cursorChat(cu, 'Migration order', t(3), [
    { role: 'user', message: { content: [{ type: 'text', text: `<timestamp>fixture</timestamp>\n<user_query>\nCheck the ${WORDS.cursor}\n</user_query>` }] } },
    { role: 'assistant', message: { content: [{ type: 'text', text: 'v3 must run before v4.' }, { type: 'tool_use', name: 'Read', input: { path: 'migrations.ts' } }] } },
    { type: 'status', status: 'done' },
  ]);
  cursorChat(IDS.cursorNoTranscript, 'Old Cursor chat', t(6), null);

  // Antigravity: ~/.gemini/antigravity-cli/conversation_summaries.db (the conversations themselves are binary and not read).
  const adb = join(home, '.gemini', 'antigravity-cli', 'conversation_summaries.db');
  mkdirSync(dirname(adb), { recursive: true });
  const db = new Database(adb);
  db.exec(`CREATE TABLE conversation_summaries (conversation_id text, title text NOT NULL DEFAULT "", preview text NOT NULL DEFAULT "", step_count integer NOT NULL DEFAULT 0,
    last_modified_time datetime NOT NULL, workspace_uris text NOT NULL, status text NOT NULL DEFAULT "", source text NOT NULL DEFAULT "", project_id text, agent_name text,
    parent_conversation_id text, nesting_depth integer, battle_id text, winning_conversation_id text, not_fully_idle numeric, killed numeric, last_user_input_time datetime,
    last_user_input_step_index integer, app_data_dir text, raw_summary blob, group_id text, PRIMARY KEY (conversation_id))`);
  const agyRow = db.prepare('INSERT INTO conversation_summaries (conversation_id, title, preview, step_count, last_modified_time, workspace_uris, status) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const stamp = (ms) => new Date(ms).toISOString().replace('T', ' ').replace('Z', '+00:00');
  agyRow.run(IDS.agy, `Build the ${WORDS.agy}`, 'Generated sitemap.xml from the routes', 7, stamp(t(4)), JSON.stringify([pathToFileURL(cwd).href]), 'CASCADE_RUN_STATUS_IDLE');
  agyRow.run(IDS.agyOtherFolder, 'Another folder', 'not this project', 3, stamp(t(4)), JSON.stringify(['file:///somewhere/else']), 'CASCADE_RUN_STATUS_IDLE');
  db.close();
  return { ids: IDS, words: WORDS };
}

/**
 * IDX-1405: chats in MANY folders for the Past chats "By folder" view (several projects and folders that are not projects, long names).
 * `folders` = [{ path, chats: [{ cli: 'claude'|'codex'|'gemini'|'grok'|'cursor'|'kimi'|'opencode', title, ageH }] }]. Every word is made up; ids are derived
 * from the folder and the chat's place so two folders never share one. Writes under `home` only (a scratch HOME).
 */
export function writeEverywhereFixture(home, folders, base = Date.parse('2026-11-24T18:00:00Z')) {
  const iso = (ms) => new Date(ms).toISOString();
  const idOf = (fi, ci, cli) => {
    const h = createHash('sha1').update(`${fi}|${ci}|${cli}`).digest('hex');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
  };
  const geminiProjects = {};
  const kimiIndex = [];
  const opencodeRows = [];
  folders.forEach((f, fi) => {
    const cwd = f.path;
    mkdirSync(cwd, { recursive: true });
    f.chats.forEach((c, ci) => {
      const at = base - c.ageH * 3_600_000;
      const id = idOf(fi, ci, c.cli);
      const ask = `${c.title} (fixture ${fi}.${ci})`;
      if (c.cli === 'claude') {
        const common = { sessionId: id, cwd, version: '2.1.295', gitBranch: 'main', userType: 'external', isSidechain: false };
        put(join(home, '.claude', 'projects', claudeDirName(cwd), `${id}.jsonl`), jsonl([
          { ...common, type: 'user', uuid: `${id}-u1`, parentUuid: null, timestamp: iso(at - 60_000), message: { role: 'user', content: ask } },
          { ...common, type: 'assistant', uuid: `${id}-a1`, parentUuid: `${id}-u1`, timestamp: iso(at), message: { id: `msg_${ci}`, type: 'message', role: 'assistant', model: 'fixture-model', content: [{ type: 'text', text: 'Done; the fixture answer.' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } },
        ]), at);
      } else if (c.cli === 'codex') {
        const d = new Date(at);
        const day = join(home, '.codex', 'sessions', String(d.getUTCFullYear()), String(d.getUTCMonth() + 1).padStart(2, '0'), String(d.getUTCDate()).padStart(2, '0'));
        put(join(day, `rollout-${iso(at).slice(0, 19).replace(/:/g, '-')}-${id}.jsonl`), jsonl([
          { timestamp: iso(at - 60_000), type: 'session_meta', payload: { id, cwd, timestamp: iso(at - 60_000), originator: 'codex_cli_rs', source: 'cli', cli_version: '0.167.1' } },
          { timestamp: iso(at - 50_000), type: 'event_msg', payload: { type: 'user_message', message: ask } },
          { timestamp: iso(at), type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Done; the fixture answer.' }] } },
        ]), at);
      } else if (c.cli === 'gemini') {
        const slug = `fixture-${fi}`;
        geminiProjects[cwd] = slug;
        put(join(home, '.gemini', 'tmp', slug, '.project_root'), cwd);
        put(join(home, '.gemini', 'tmp', slug, 'chats', `session-${iso(at).slice(0, 16).replace(/:/g, '-')}-${id.slice(0, 8)}.jsonl`), jsonl([
          { sessionId: id, projectHash: createHash('sha256').update(cwd).digest('hex'), startTime: iso(at - 60_000), lastUpdated: iso(at), kind: 'main' },
          { id: `${id}-u1`, timestamp: iso(at - 60_000), type: 'user', content: [{ text: ask }] },
          { id: `${id}-a1`, timestamp: iso(at), type: 'gemini', content: 'Done; the fixture answer.', model: 'fixture-model' },
        ]), at);
      } else if (c.cli === 'grok') {
        const gdir = join(home, '.grok', 'sessions', encodeURIComponent(cwd), id);
        put(join(gdir, 'summary.json'), JSON.stringify({ info: { id, cwd }, agent_id: 'fixture', session_summary: c.title, created_at: iso(at - 60_000), updated_at: iso(at),
          num_messages: 2, num_chat_messages: 2, chat_format_version: 1, git_root_dir: cwd, last_active_at: iso(at), generated_title: c.title }), at);
        put(join(gdir, 'chat_history.jsonl'), jsonl([
          { type: 'user', prompt_index: 0, content: `<user_query>${ask}</user_query>` },
          { type: 'assistant', content: 'Done; the fixture answer.', tool_calls: [] },
        ]), at);
      } else if (c.cli === 'kimi') {
        // IDX-1405: Kimi Code 0.20 shapes (session_index.jsonl + state.json + agents/main/wire.jsonl).
        const dir = join(home, '.kimi-code', 'sessions', `wd_${fi}`, id);
        put(join(dir, 'state.json'), JSON.stringify({ createdAt: iso(at - 60_000), updatedAt: iso(at), title: c.title, lastPrompt: ask }), at);
        put(join(dir, 'agents', 'main', 'wire.jsonl'), jsonl([
          { type: 'context.append_message', message: { role: 'user', content: [{ type: 'text', text: ask }] }, time: 1 },
          { type: 'context.append_loop_event', event: { type: 'content.part', turnId: '0', step: 1, part: { type: 'text', text: 'Done; the fixture answer.' } }, time: 2 },
        ]), at);
        kimiIndex.push({ sessionId: id, sessionDir: dir, workDir: cwd });
      } else if (c.cli === 'opencode') {
        opencodeRows.push({ id, cwd, title: c.title, ask, at });
      } else if (c.cli === 'cursor') {
        const cdir = join(home, '.cursor', 'chats', createHash('md5').update(cwd).digest('hex'), id);
        put(join(cdir, 'meta.json'), JSON.stringify({ schemaVersion: 1, createdAtMs: at - 60_000, hasConversation: true, updatedAtMs: at, cwd }), at);
        put(join(home, '.cursor', 'projects', cursorSlug(cwd), 'agent-transcripts', id, `${id}.jsonl`), jsonl([
          { role: 'user', message: { content: [{ type: 'text', text: `<user_query>\n${ask}\n</user_query>` }] } },
          { role: 'assistant', message: { content: [{ type: 'text', text: 'Done; the fixture answer.' }] } },
        ]), at);
      }
    });
  });
  if (Object.keys(geminiProjects).length) put(join(home, '.gemini', 'projects.json'), JSON.stringify({ projects: geminiProjects }, null, 2));
  if (kimiIndex.length) put(join(home, '.kimi-code', 'session_index.jsonl'), jsonl(kimiIndex));
  if (opencodeRows.length) {
    // OpenCode 2.2 shapes: one SQLite file, tables session_v2 + session_message.
    const file = join(home, '.local', 'share', 'opencode', 'opencode.db');
    mkdirSync(dirname(file), { recursive: true });
    const db = new Database(file);
    db.exec(`CREATE TABLE session_v2 (id text PRIMARY KEY, project_id text, parent_id text, directory text NOT NULL, title text, time_created integer, time_updated integer, time_archived integer);
      CREATE TABLE session_message (id text PRIMARY KEY, session_id text NOT NULL, type text NOT NULL, seq integer NOT NULL, time_created integer, time_updated integer, data text NOT NULL);`);
    for (const r of opencodeRows) {
      db.prepare('INSERT INTO session_v2 VALUES (?,?,?,?,?,?,?,?)').run(r.id, 'fixture', null, r.cwd, r.title, r.at - 60_000, r.at, null);
      db.prepare('INSERT INTO session_message VALUES (?,?,?,?,?,?,?)').run(`${r.id}-u`, r.id, 'user', 1, r.at - 60_000, r.at - 60_000, JSON.stringify({ text: r.ask }));
      db.prepare('INSERT INTO session_message VALUES (?,?,?,?,?,?,?)').run(`${r.id}-a`, r.id, 'assistant', 2, r.at, r.at, JSON.stringify({ content: [{ type: 'text', text: 'Done; the fixture answer.' }] }));
    }
    db.close();
  }
}

/**
 * Ticket 1526: hand-written stores that carry token figures, for the whole-Mac Activity index. Under `home` only (a scratch HOME).
 * Claude: one chat in `cwd` with a reply written on two lines (one reply, counted once), a second reply on the next day, a sub-agent file whose tokens
 * join its parent, and a held chat id (`held`). Gemini: one chat whose reply carries a `tokens` block. Codex and Grok record no tokens.
 * All words are made up; the ids are fixed so a test can name them.
 */
export const MAC_IDS = {
  claude: 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',
  claudeHeld: 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
  gemini: 'cccccccc-3333-4333-8333-cccccccccccc',
  codex: 'dddddddd-4444-4444-8444-dddddddddddd',
  grok: 'eeeeeeee-5555-4555-8555-eeeeeeeeeeee',
  cursor: 'ffffffff-6666-4666-8666-ffffffffffff',
};
export function writeMacUsageFixture(home, cwd, base = Date.parse('2026-11-20T12:00:00Z')) {
  const iso = (ms) => new Date(ms).toISOString();
  const day2 = base + 24 * 3_600_000;
  const c = MAC_IDS.claude;
  const common = { sessionId: c, cwd, version: '2.1.295', isSidechain: false };
  const assistant = (uuid, at, id, usage, model = 'fixture-model') => ({ ...common, type: 'assistant', uuid, timestamp: iso(at), message: { id, type: 'message', role: 'assistant', model, content: [{ type: 'text', text: 'fixture reply' }], usage } });
  const dir = join(home, '.claude', 'projects', claudeDirName(cwd));
  put(join(dir, `${c}.jsonl`), jsonl([
    { ...common, type: 'user', uuid: 'u1', timestamp: iso(base), message: { role: 'user', content: 'fixture prompt one' } },
    assistant('a1', base + 1000, 'msg_one', { input_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: 3 }),
    assistant('a1b', base + 2000, 'msg_one', { input_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: 40 }),
    { ...common, type: 'user', uuid: 'u2', timestamp: iso(day2), message: { role: 'user', content: 'fixture prompt two' } },
    assistant('a2', day2 + 1000, 'msg_two', { input_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 7 }),
    assistant('a3', day2 + 2000, 'msg_syn', { input_tokens: 0, output_tokens: 0 }, '<synthetic>'),
  ]), base);
  put(join(dir, c, 'subagents', 'agent-x1.jsonl'), jsonl([
    { ...common, isSidechain: true, type: 'assistant', uuid: 'sa1', timestamp: iso(base + 3000), message: { id: 'msg_sub', type: 'message', role: 'assistant', model: 'fixture-model', content: [{ type: 'text', text: 'fixture sub-agent' }], usage: { input_tokens: 1, output_tokens: 11 } } },
  ]), base + 3000);
  const h = MAC_IDS.claudeHeld;
  put(join(dir, `${h}.jsonl`), jsonl([
    { ...common, sessionId: h, type: 'user', uuid: 'hu1', timestamp: iso(base), message: { role: 'user', content: 'fixture held prompt' } },
    { ...common, sessionId: h, type: 'assistant', uuid: 'ha1', timestamp: iso(base + 1000), message: { id: 'msg_held', type: 'message', role: 'assistant', model: 'fixture-model', content: [{ type: 'text', text: 'fixture' }], usage: { input_tokens: 9, output_tokens: 900 } } },
  ]), base);
  const g = MAC_IDS.gemini;
  put(join(home, '.gemini', 'projects.json'), JSON.stringify({ projects: { [cwd]: 'fixture-mac' } }, null, 2));
  put(join(home, '.gemini', 'tmp', 'fixture-mac', '.project_root'), cwd);
  put(join(home, '.gemini', 'tmp', 'fixture-mac', 'chats', `session-2026-11-20T12-00-${g.slice(0, 8)}.jsonl`), jsonl([
    { sessionId: g, projectHash: createHash('sha256').update(cwd).digest('hex'), startTime: iso(base), lastUpdated: iso(base + 5000), kind: 'main' },
    { id: 'g-u1', timestamp: iso(base), type: 'user', content: [{ text: 'fixture gemini prompt' }] },
    { id: 'g-a1', timestamp: iso(base + 5000), type: 'gemini', content: 'fixture gemini reply', model: 'fixture-gemini', tokens: { input: 50, output: 8, cached: 20, thoughts: 4, tool: 0, total: 62 } },
  ]), base + 5000);
  const x = MAC_IDS.codex;
  const cd = new Date(base);
  put(join(home, '.codex', 'sessions', String(cd.getUTCFullYear()), String(cd.getUTCMonth() + 1).padStart(2, '0'), String(cd.getUTCDate()).padStart(2, '0'), `rollout-${iso(base).slice(0, 19).replace(/:/g, '-')}-${x}.jsonl`), jsonl([
    { timestamp: iso(base), type: 'session_meta', payload: { id: x, cwd, timestamp: iso(base), originator: 'codex_cli_rs', source: 'cli' } },
    { timestamp: iso(base + 1000), type: 'event_msg', payload: { type: 'user_message', message: 'fixture codex prompt' } },
    { timestamp: iso(base + 2000), type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'fixture codex reply' }] } },
  ]), base + 2000);
  const k = MAC_IDS.grok;
  const gdir = join(home, '.grok', 'sessions', encodeURIComponent(cwd), k);
  put(join(gdir, 'summary.json'), JSON.stringify({ info: { id: k, cwd }, created_at: iso(base), updated_at: iso(base + 1000), generated_title: 'fixture' }), base + 1000);
  put(join(gdir, 'chat_history.jsonl'), jsonl([
    { type: 'user', prompt_index: 0, content: '<user_query>fixture grok prompt</user_query>' },
    { type: 'assistant', content: 'fixture grok reply', tool_calls: [] },
  ]), base + 1000);
  return { ids: MAC_IDS, base };
}
