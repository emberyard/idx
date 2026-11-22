// IDX-1349: the heavy demo profile the speed sweep (speed-sweep-check.mjs) measures on. Invented data only, written into a scratch
// idx.db (never the user's): 30 projects, 300 chats (10 per project), one chat of 400 turns with long code blocks and tables, and a
// git project with uncommitted changes for the Changes tab.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { seedMessy } from './dogfood-lib.mjs';

export const PROJECTS = 30;
export const CHATS_PER_PROJECT = 10;
export const LONG_TURNS = 400;
/** Five 400-turn chats (project 01's first five), so the first open of a long chat can be timed five times. The first is "the" long chat. */
export const LONG_IDS = Array.from({ length: 5 }, (_, i) => `speed-long-${i}`);
export const LONG_ID = LONG_IDS[0];
/** Short chats of project 01 the sweep switches between. */
export const SHORT_IDS = Array.from({ length: 5 }, (_, i) => `speed-p0-c${i + 5}`);
/** The last words of every seeded chat: the switch is done when its transcript shows them. */
export const marker = (id) => `Last note for ${id}.`;
/** The chats that stream at once during the sweep (8, none of them the one on screen). */
export const STREAM_IDS = Array.from({ length: 8 }, (_, i) => `speed-p${i + 1}-c0`);

const code = (n, k) => ['```ts', ...Array.from({ length: n }, (_, j) => `export function step${k}_${j}(input: Record<string, number>): number { return Object.values(input).reduce((a, b) => a + b * ${j}, ${k}); }`), '```'].join('\n');
const table = (rows, k) => ['| file | lines | change | owner |', '|---|---:|---|---|', ...Array.from({ length: rows }, (_, j) => `| src/area${k}/file${j}.ts | ${(j * 37 + k) % 400} | ${j % 3 ? 'edited' : 'new'} | agent ${j % 5} |`)].join('\n');

/** Every 5th answer of the long chat gets an 80-line code block and a 20-row table on top of seedMessy's turn shapes. */
function seedLongExtras(db, sessionId, turns, startTs) {
  const ins = db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)');
  for (let i = 5; i <= turns; i += 5) {
    ins.run(`${sessionId}:x${i}`, sessionId, 'assistant', JSON.stringify([{ type: 'text', text: `Summary of steps ${i - 4} to ${i}:\n\n${code(80, i)}\n\n${table(20, i)}\n\nAll of it builds.` }]), startTs + i * 15000 + 9000);
  }
}

/**
 * `projects`: what project.createSandbox returned (30 of them, the first made with gitInit). Writes sessions and messages.
 * Returns the ids it made.
 */
export function seedSpeedData(dbPath, projects) {
  const db = new DatabaseSync(dbPath);
  const now = Date.now();
  const sess = db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at) VALUES (?, ?, 'personal', 'claude', ?, 'idle', NULL, ?, ?, ?)`);
  const topics = ['parser refactor', 'flaky test hunt', 'docs pass', 'release notes', 'cache keys', 'login bug', 'build speed', 'icons', 'settings copy', 'phone pairing'];
  const ids = [];
  db.exec('BEGIN');
  projects.forEach((p, pi) => {
    for (let c = 0; c < CHATS_PER_PROJECT; c++) {
      const long = pi === 0 && c < LONG_IDS.length;
      const id = long ? LONG_IDS[c] : `speed-p${pi}-c${c}`;
      const at = now - (pi * CHATS_PER_PROJECT + c) * 60_000;
      sess.run(id, p.id, long ? `long build log review ${c + 1} (400 turns)` : `${topics[c]} · ${p.name}`, at - 3_600_000, at, at);
      const start = at - (long ? 8_000_000 : 3_600_000); // a long chat's turns end before its last note
      if (long) { seedMessy(db, id, { turns: LONG_TURNS, startTs: start }); seedLongExtras(db, id, LONG_TURNS, start); }
      else seedMessy(db, id, { turns: 3, startTs: start });
      db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(`${id}:marker`, id, 'assistant', JSON.stringify([{ type: 'text', text: marker(id) }]), at - 1000);
      ids.push(id);
    }
  });
  db.exec('COMMIT');
  db.close();
  return ids;
}

/** Uncommitted edits in the git project so the Changes tab has a real diff, and a few files for the Files tab. */
export function seedGitChanges(root) {
  const git = (...a) => execFileSync('git', ['-C', root, ...a], { stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_NAME: 'speed', GIT_AUTHOR_EMAIL: 'speed@example.invalid', GIT_COMMITTER_NAME: 'speed', GIT_COMMITTER_EMAIL: 'speed@example.invalid' } });
  mkdirSync(join(root, 'src'), { recursive: true });
  for (let f = 0; f < 12; f++) writeFileSync(join(root, 'src', `file${f}.ts`), Array.from({ length: 200 }, (_, j) => `export const v${j} = ${j};`).join('\n') + '\n');
  try { git('rev-parse', '--git-dir'); } catch { git('init', '-q'); }
  git('add', '-A'); git('commit', '-q', '-m', 'seed', '--allow-empty');
  for (let f = 0; f < 6; f++) writeFileSync(join(root, 'src', `file${f}.ts`), Array.from({ length: 220 }, (_, j) => `export const v${j} = ${j % 7 === 0 ? j * 2 : j};`).join('\n') + '\n');
}
