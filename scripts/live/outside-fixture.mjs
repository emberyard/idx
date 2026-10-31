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
