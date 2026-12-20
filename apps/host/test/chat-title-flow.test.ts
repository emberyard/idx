import type { SessionStoreFns } from '@idx/adapter-claude';
import { afterEach, describe, expect, it } from 'vitest';
import { CHAT_FORK, CHAT_TITLE, DEFAULT_SESSION_TITLE, RECAP } from '@idx/protocol/config';
import { shortenAutoTitles } from '../src/projects/chat-titles.js';
import { titleFromPrompt } from '../src/projects/sandbox.js';
import { ProjectService } from '../src/projects/project-service.js';
import { makeTestEnv, type TestEnv } from './helpers.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

type Info = NonNullable<Awaited<ReturnType<SessionStoreFns['getSessionInfo']>>>;
const LONG = 'Please refactor the authentication middleware so that it handles expired tokens gracefully. Also update the docs and the tests.';

const MIG = 'Fix the thing where the sidebar shows long titles everywhere. Then do more of the other work as well.';

let env: SessionEnv | TestEnv | undefined;
afterEach(() => { env?.cleanup(); env = undefined; });

/** The CLI's own title, as the SDK reports it (custom or generated: both arrive as `customTitle`). */
function cliStore() {
  let customTitle: string | undefined;
  const fns = { listSessions: async () => [], getSessionMessages: async () => [], getSessionInfo: async (id: string) => ({ sessionId: id, summary: 'x', lastModified: 1, ...(customTitle ? { customTitle } : {}) }) as Info } as unknown as SessionStoreFns;
  return { fns, set: (t: string | undefined) => { customTitle = t; } };
}

describe('IDX-180 title pipeline: precedence user > cli > auto-local', () => {
  it('a long first message becomes a short title; the full text is kept for the tooltip', async () => {
    const cli = cliStore();
    const e = makeSessionEnv({ autoReply: true, claudeSessions: cli.fns });
    env = e;
    const { project, session } = await e.sessions.quickStart();
    await e.sessions.send(session.id, { text: LONG });
    const s = e.sessions.get(session.id);
    expect(s.title).toBe('Please refactor the authentication…');
    expect(s.titleSource).toBe('auto-local');
    expect(s.titleFull).toBe('Please refactor the authentication middleware so that it handles expired tokens gracefully');
    expect(e.projects.get(project.id).name).toBe(s.title);
  });

  it('an attachment-only first message is named for what it carries', async () => {
    const e = makeSessionEnv({ autoReply: true });
    env = e;
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    await e.sessions.send(s.id, { text: '', images: ['/tmp/Screenshot 2026-10-14.png'] });
    expect(e.sessions.get(s.id).title).toBe(CHAT_TITLE.screenshotOnly);
  });

  it('the CLI\'s own title replaces the local one once it exists, and the quick chat\'s name follows', async () => {
    const cli = cliStore();
    const e = makeSessionEnv({ autoReply: true, claudeSessions: cli.fns });
    env = e;
    const { project, session } = await e.sessions.quickStart();
    await e.sessions.send(session.id, { text: LONG });
    await e.sessions.refreshCliTitle(session.id); // nothing generated yet: unchanged
    expect(e.sessions.get(session.id).titleSource).toBe('auto-local');
    cli.set('Handle expired auth tokens');
    await e.sessions.refreshCliTitle(session.id);
    expect(e.sessions.get(session.id)).toMatchObject({ title: 'Handle expired auth tokens', titleSource: 'cli' });
    expect(e.projects.get(project.id).name).toBe('Handle expired auth tokens');
  });

  it('ticket 1759: a title given at create is kept against the CLI title; no title lets the CLI name it', async () => {
    const cli = cliStore();
    const e = makeSessionEnv({ autoReply: true, claudeSessions: cli.fns });
    env = e;
    const named = await e.sessions.create({ projectId: e.projectId, kind: 'claude', title: 'Status and what is new' });
    const plain = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    await e.sessions.send(named.id, { text: LONG });
    await e.sessions.send(plain.id, { text: LONG });
    cli.set('Dashboard chat');
    await e.sessions.refreshCliTitle(named.id);
    await e.sessions.refreshCliTitle(plain.id);
    expect(e.sessions.get(named.id)).toMatchObject({ title: 'Status and what is new', titleSource: 'user' });
    expect(e.sessions.get(plain.id)).toMatchObject({ title: 'Dashboard chat', titleSource: 'cli' });
  });

  it('a user rename always wins and is never overwritten by a CLI title or a first prompt', async () => {
    const cli = cliStore();
    const e = makeSessionEnv({ autoReply: true, claudeSessions: cli.fns });
    env = e;
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    e.sessions.rename(s.id, '  My own name ');
    await e.sessions.send(s.id, { text: LONG });
    expect(e.sessions.get(s.id)).toMatchObject({ title: 'My own name', titleSource: 'user' });
    cli.set('Something the CLI made up');
    await e.sessions.refreshCliTitle(s.id);
    expect(e.sessions.get(s.id)).toMatchObject({ title: 'My own name', titleSource: 'user' });
    expect(e.sessions.get(s.id).titleFull).toBeUndefined();
  });

  it('a rename after a CLI title wins too (cli < user)', async () => {
    const cli = cliStore();
    const e = makeSessionEnv({ autoReply: true, claudeSessions: cli.fns });
    env = e;
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    await e.sessions.send(s.id, { text: 'hello there' });
    cli.set('Greeting');
    await e.sessions.refreshCliTitle(s.id);
    expect(e.sessions.get(s.id).titleSource).toBe('cli');
    e.sessions.rename(s.id, 'Mine');
    cli.set('Another CLI title');
    await e.sessions.refreshCliTitle(s.id);
    expect(e.sessions.get(s.id)).toMatchObject({ title: 'Mine', titleSource: 'user' });
  });

  it('a long CLI title is shortened too', async () => {
    const cli = cliStore();
    const e = makeSessionEnv({ autoReply: true, claudeSessions: cli.fns });
    env = e;
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    await e.sessions.send(s.id, { text: 'hi' });
    cli.set('Understand how the API router handles nested resource authorisation and caching');
    await e.sessions.refreshCliTitle(s.id);
    const got = e.sessions.get(s.id);
    expect(got.title.endsWith('…')).toBe(true);
    expect(got.titleFull).toContain('authorisation');
  });
});

describe('IDX-180 one-time migration of existing chats', () => {
  it('shortens titles an older build made from a prompt, keeps the full text, never touches renames, is idempotent', async () => {
    const e = makeTestEnv();
    env = e;
    const projects = new ProjectService(e.deps);
    const db = e.deps.db;
    const sandbox = await projects.createSandbox({ name: titleFromPrompt(MIG, 40) });
    let n = 0;
    const session = (title: string, prompt?: string, projectId = sandbox.id, kind = 'claude') => {
      const id = `s${++n}`; const t = e.tick();
      db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, pinned, archived)
        VALUES (?, ?, 'personal', ?, ?, 'idle', ?, ?, ?, 0, 0)`).run(id, projectId, kind, title, t, t, t);
      if (prompt !== undefined) db.prepare("INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, 'user', ?, ?)").run(`m${id}`, id, JSON.stringify([{ type: 'text', text: prompt }]), t);
      return id;
    };
    const auto = session(titleFromPrompt(MIG, 40), MIG);
    const imported = session(MIG.slice(0, 120).trim(), MIG);
    const renamed = session('Auth work', MIG);
    const renamedSameAsPrompt = session('Fix it', 'Fix it');
    const fresh = session(DEFAULT_SESSION_TITLE);
    const shell = session('zsh', undefined, sandbox.id, 'shell');
    const row = (id: string) => db.prepare('SELECT title, title_source AS source, title_full AS full FROM sessions WHERE id = ?').get(id) as { title: string; source: string | null; full: string | null };
    const before = db.prepare('SELECT COUNT(*) AS c FROM messages').get() as { c: number };

    expect(shortenAutoTitles(db)).toEqual({ classified: 5, shortened: 2, projects: 1 });
    expect(row(auto)).toEqual({ title: 'Fix the thing where the sidebar shows long…', source: 'auto-local', full: 'Fix the thing where the sidebar shows long titles everywhere' });
    expect(row(imported).title).toBe('Fix the thing where the sidebar shows long…');
    expect(row(renamed)).toEqual({ title: 'Auth work', source: 'user', full: null });
    expect(row(renamedSameAsPrompt)).toEqual({ title: 'Fix it', source: 'auto-local', full: null });
    expect(row(fresh).source).toBe('auto-local');
    expect(row(shell).source).toBeNull();
    expect(projects.get(sandbox.id).name).toBe('Fix the thing where the sidebar shows long…');
    expect((db.prepare('SELECT COUNT(*) AS c FROM messages').get() as { c: number }).c).toBe(before.c);
    expect(shortenAutoTitles(db)).toEqual({ classified: 0, shortened: 0, projects: 0 });
  });
});

describe('ticket 1816: a continued chat is named by what the person typed, not by the carried conversation', () => {
  const pack = `${CHAT_FORK.copy.pack.heading('Claude', 'Plan the release', 'abc-123')}\n\n## ${CHAT_FORK.copy.pack.turns}\n${CHAT_FORK.copy.pack.me}: ship it\n${CHAT_FORK.copy.pack.reply}: done\n${CHAT_FORK.copy.pack.next}\n`;
  const handoff = `${RECAP.copy.handoff.heading}\n\n${RECAP.copy.handoff.from('Fix the build', 'x-1')}\n\n${RECAP.copy.handoff.next}\n`;
  const first = async (text: string) => {
    const e = makeSessionEnv({ autoReply: true });
    env = e;
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    await e.sessions.send(s.id, { text });
    return e.sessions.get(s.id);
  };

  it('a fork pack plus a typed message: the title comes from the typed words', async () => {
    const s = await first(`${pack}\nAdd a retry to the upload step`);
    expect(s.title).toBe('Add a retry to the upload step');
    expect(s.title).not.toMatch(/Earlier part/);
  });

  it('ticket 1857: the pack sent as the Pasted text chip, with typed words: titled by the typed words', async () => {
    const s = await first(`Add a retry to the upload step\n\nPasted text:\n\`\`\`\n${pack}\n\`\`\``);
    expect(s.title).toBe('Add a retry to the upload step');
  });

  it('ticket 1857: the pack sent as the Pasted text chip, nothing typed: the parent title plus (continued)', async () => {
    const s = await first(`Pasted text:\n\`\`\`\n${pack}\n\`\`\``);
    expect(s.title).toBe('Plan the release (continued)');
  });

  it('a fork pack with nothing typed: the parent title plus (continued)', async () => {
    const s = await first(pack);
    expect(s.title).toBe('Plan the release (continued)');
  });

  it('a hand-off message is read the same way, typed words or not', async () => {
    expect((await first(`${handoff}Now fix the lint errors`)).title).toBe('Now fix the lint errors');
    expect((await first(handoff)).title).toBe('Fix the build (continued)');
  });
});
