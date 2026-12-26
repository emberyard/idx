// Ticket 1977: a chat that was in a terminal is never silently empty, never someone else's conversation, never stuck.
import { afterEach, expect, it, vi } from 'vitest';
import { mkdirSync, realpathSync, rmSync, writeFileSync, utimesSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { join } from 'node:path';
import { AttentionService } from '../src/attention/attention-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { SessionService } from '../src/sessions/session-service.js';
import { folderConversations } from '../src/sessions/terminal-conversations.js';
import { transcriptFilePath } from '../src/sessions/transcript-file.js';
import { makeTestEnv, unlockedSecrets } from './helpers.js';
let env: any, cfg: string, sessions: any, pid: number | undefined, made: any[] = [], projectId: string, kids: any[] = [];
afterEach(async () => { for (const k of kids) try { process.kill(-k.pid, 'SIGKILL'); } catch {} kids = []; pid = undefined; vi.unstubAllEnvs(); await sessions?.stopAll(); env?.cleanup(); });
const u = (n: number) => `${String(n).padStart(8, '0')}-1111-4111-8111-111111111111`;
let profiles: ProfileService, projects: ProjectService;
const host = () => {
  sessions = new SessionService({ ...env.deps, home: join(env.root, 'home'), projects, profiles, attention: new AttentionService(env.deps),
    claudeSessions: { listSessions: async () => [], getSessionInfo: async () => undefined, getSessionMessages: async () => [] } as any,
    drivers: { claude: (id: string) => { const d = new FakeDriver(id, { now: env.deps.now }); made.push(d); return d; } } } as any);
  sessions.setHandoffTerminals({ close: () => {}, has: () => true, shellPid: () => pid });
};
const setup = () => {
  env = makeTestEnv(); made = []; cfg = join(env.root, 'cfg'); mkdirSync(cfg); vi.stubEnv('CLAUDE_CONFIG_DIR', cfg);
  env.deps.now = () => Date.now();
  profiles = new ProfileService(env.deps, unlockedSecrets(env.deps), { home: join(env.root, 'home'), env: {} } as any);
  projects = new ProjectService(env.deps);
  host();
  projectId = projects.create({ path: env.root }).id;
};
const write = (id: string, started: number, entrypoint = 'cli', at = Date.now(), text = 'words ' + id.slice(0, 8)) => {
  const f = transcriptFilePath(cfg, realpathSync(env.root), id); mkdirSync(join(f, '..'), { recursive: true });
  writeFileSync(f, JSON.stringify({ type: 'user', entrypoint, timestamp: new Date(started).toISOString(), message: { role: 'user', content: text } }) + '\n'); utimesSync(f, at / 1000, at / 1000);
};
const chat = async (id?: string) => { const s = await sessions.create({ projectId, kind: 'claude', deferStart: true }); if (id) sessions.update(s.id, { providerSessionId: id }); return s.id as string; };
const notices = (id: string) => sessions.store.listMessages(id, { limit: 50 }).flatMap((m: any) => m.parts.filter((p: any) => p.type === 'notice').map((p: any) => p.title));
const said = (id: string) => sessions.store.saveMessage?.({ id: 'u' + id, sessionId: id, role: 'user', ts: Date.now(), parts: [{ type: 'text', text: 'hi' }] }) ?? sessions.saveMessage({ id: 'u' + id, sessionId: id, role: 'user', ts: Date.now(), parts: [{ type: 'text', text: 'hi' }] });
const tryIt = (p: Promise<unknown>) => p.then(() => 'sent', (e: Error) => e.message);
const send = (id: string) => tryIt(sessions.send(id, { text: 'go on' }));
/** The CLI's own word that a prompt was submitted in the tab. */
const submit = (tabId: string) => sessions.terminalSignal(tabId, { kind: 'working' });
const unsent = (id: string) => sessions.store.outboxPaused(id).map((e: { text: string }) => e.text);
const offer = (id: string) => sessions.terminalConversations(id) as Promise<{ offer: boolean; items: Array<{ id: string }> }>;

/** A tab: a shell, and what it started. Each gets the note a Claude CLI keeps about itself. */
const tab = async (notes: Array<{ sessionId: string; entrypoint: string }>) => {
  const sh = spawn('/bin/sh', ['-c', '/bin/sh -c "sleep 50; true" ; true'], { detached: true }); kids.push(sh); pid = sh.pid;
  await new Promise((r) => setTimeout(r, 500));
  const pids = [sh.pid!, Number(execFileSync('/usr/bin/pgrep', ['-P', String(sh.pid)]).toString().trim())];
  mkdirSync(join(cfg, 'sessions'), { recursive: true });
  notes.forEach((n, i) => writeFileSync(join(cfg, 'sessions', `${pids[i]}.json`), JSON.stringify({ pid: pids[i], cwd: realpathSync(env.root), kind: 'interactive', ...n })));
};

it('never adopts a helper the CLI in the tab started', async () => {
  setup(); const id = await chat(u(1)); write(u(1), Date.now()); said(id);
  await sessions.pauseForHandoff(id, 't1');
  write(u(2), Date.now(), 'sdk-ts');
  await tab([{ sessionId: u(1), entrypoint: 'cli' }, { sessionId: u(2), entrypoint: 'sdk-cli' }]);
  await sessions.returnToChat(id, { noResume: true });
  expect(sessions.get(id).providerSessionId).toBe(u(1));
});

it('a terminal nothing was typed in refuses nothing, before and after Start over', async () => {
  setup(); const id = await chat(); await sessions.pauseForHandoff(id, 't1'); await sessions.returnToChat(id); write(u(9), Date.now());
  expect(await send(id)).toBe('sent');
  await sessions.startOver(id);
  expect(await send(id)).toBe('sent');
});

it('a prompt sent in a terminal whose conversation is not there: messages wait, and go once after the pick', async () => {
  setup(); const id = await chat(); await sessions.pauseForHandoff(id, 't1'); submit('t1'); write(u(7), Date.now() + 10);
  // Programs' runs in the same folder, newer than the person's: left out before anything is counted.
  for (let i = 0; i < 201; i++) write(u(1000 + i), Date.now(), 'sdk-ts', Date.now() + 5000);
  await sessions.returnToChat(id);
  await sessions.send(id, { text: 'from the phone', via: 'phone', clientId: 'c1' });
  await sessions.send(id, { text: 'from the phone', via: 'phone', clientId: 'c1' });
  expect(unsent(id)).toEqual(['from the phone']);
  expect(made).toHaveLength(0);
  expect((await offer(id)).items.map((c) => c.id)).toEqual([u(7)]);
  await sessions.useConversation(id, u(7));
  expect(unsent(id)).toEqual([]);
  const said_ = sessions.store.listMessages(id, { limit: 20 }).filter((m: { role: string }) => m.role === 'user');
  expect(said_.map((m: { parts: Array<{ text?: string }> }) => m.parts[0]!.text)).toEqual(['from the phone']);
});

it('is caught for a chat from before stays were recorded, by what the database kept', async () => {
  setup(); const id = await chat(); await sessions.pauseForHandoff(id, 't1'); await sessions.returnToChat(id); write(u(8), Date.now());
  sessions.store.ledgerSet(`terminalStay:${id}`, undefined);
  env.deps.db.prepare("INSERT INTO time_spans (id, kind, start_ts, day, session_id) VALUES ('s', 'agent', 1, '2026-01-01', ?)").run(id);
  await sessions.send(id, { text: 'go on' });
  expect(unsent(id)).toEqual(['go on']);
});

it('starts as always with no sign that a prompt was sent in a terminal', async () => {
  setup(); const id = await chat(u(40)); write(u(9), Date.now()); // an id, never written, beside someone else's
  expect(await send(id)).toBe('sent');
  expect(made).toHaveLength(1);
  expect(await offer(id)).toMatchObject({ offer: false });
});

it('never offers a conversation another chat had before its /clear, archived or not', async () => {
  setup(); const a = await chat(u(1)); await sessions.pauseForHandoff(a, 'tA'); write(u(1), Date.now()); said(a);
  const b = await chat(u(5)); await sessions.pauseForHandoff(b, 'tB');
  sessions.terminalSignal('tA', { kind: 'session', providerSessionId: u(6), source: 'clear' });
  await sessions.returnToChat(a, { noResume: true }); await sessions.archive(a);
  await sessions.returnToChat(b, { noResume: true });
  expect((await offer(b)).items).toEqual([]);
  await expect(sessions.useConversation(b, u(1))).rejects.toThrow();
});

it('says so, with the menu entry, when an older conversation was used by hand', async () => {
  setup(); const id = await chat(u(1)); write(u(1), Date.now()); said(id);
  await sessions.pauseForHandoff(id, 't1'); submit('t1'); write(u(3), Date.now() - 86_400_000, 'cli', Date.now() + 3000);
  utimesSync(transcriptFilePath(cfg, realpathSync(env.root), u(1)), 1, 1);
  await sessions.returnToChat(id, { noResume: true });
  expect(notices(id)).toContain('The terminal also used another conversation');
  expect(await offer(id)).toMatchObject({ offer: true, items: [{ id: u(3) }] });
});

it('leaves a healthy chat alone, whatever else is written in its folder', async () => {
  setup(); const id = await chat(u(1)); write(u(1), Date.now(), 'sdk-ts', Date.now() + 9000); said(id);
  await sessions.pauseForHandoff(id, 't1'); submit('t1'); write(u(9), Date.now(), 'cli', Date.now() + 2000);
  await sessions.returnToChat(id, { noResume: true });
  expect(notices(id)).toEqual([]);
  expect(await offer(id)).toMatchObject({ offer: false });
});

it('a /resume in the tab never takes a conversation another chat had', async () => {
  setup(); const a = await chat(u(1)); write(u(1), Date.now()); said(a); await sessions.pauseForHandoff(a, 'tA');
  sessions.terminalSignal('tA', { kind: 'session', providerSessionId: u(6), source: 'clear' });
  const b = await chat(u(2)); write(u(2), Date.now()); said(b); await sessions.pauseForHandoff(b, 'tB');
  sessions.terminalSignal('tB', { kind: 'session', providerSessionId: u(1), source: 'resume' });
  await new Promise((r) => setTimeout(r, 200));
  expect(sessions.get(b).providerSessionId).toBe(u(2));
});

it('starts clean after a /clear with nothing said, and keeps the earlier one reachable', async () => {
  setup(); const id = await chat(u(1)); write(u(1), Date.now(), 'sdk-ts'); said(id); // begun in the chat view
  await sessions.pauseForHandoff(id, 't1'); sessions.terminalSignal('t1', { kind: 'session', providerSessionId: u(2), source: 'clear' });
  await sessions.returnToChat(id);
  expect(await send(id)).toBe('sent');
  expect(made.at(-1)?.resumedFrom ?? null).toBeNull();
  expect(notices(id)).toContain('Cleared in the terminal');
  expect((await offer(id)).items.map((c) => c.id)).toContain(u(1));
});

it('a host killed while the chat is in its terminal resumes that conversation', async () => {
  setup(); const id = await chat(); await sessions.pauseForHandoff(id, 't1'); submit('t1');
  const mine = sessions.get(id).providerSessionId as string; write(mine, Date.now());
  host(); // the old one is gone without a word
  await sessions.returnToChat(id, { terminalClosed: true });
  expect(await send(id)).toBe('sent');
  expect(sessions.get(id).providerSessionId).toBe(mine);
});

it('a first line longer than the head, or only commands, is still found', async () => {
  setup(); write(u(1), Date.now(), 'cli', Date.now(), 'x'.repeat(9_000_000)); write(u(2), Date.now(), 'cli', Date.now(), '<command-name>/model</command-name>');
  const { list } = await folderConversations([cfg], env.root, 0);
  expect(list.map((c) => [c.id, c.words]).sort()).toEqual([[u(1), ''], [u(2), '']]);
});

it('keeps what the tab had open when Return was pressed, for a tab closed afterwards', async () => {
  setup(); const id = await chat(); await sessions.pauseForHandoff(id, 't1');
  write(u(7), Date.now()); await tab([{ sessionId: u(7), entrypoint: 'cli' }]);
  sessions.terminalPerson('t1');
  await new Promise((r) => setTimeout(r, 500));
  pid = undefined; // closed
  await sessions.returnToChat(id, { terminalClosed: true });
  expect(sessions.get(id).providerSessionId).toBe(u(7));
});

it('does not nag a healthy chat held in a terminal across the update', async () => {
  setup(); const id = await chat(u(1)); write(u(1), Date.now() - 3_600_000, 'sdk-ts', Date.now() - 3_600_000); said(id);
  await sessions.pauseForHandoff(id, 't1'); env.deps.db.prepare("DELETE FROM settings WHERE key LIKE 'terminal%'").run();
  write(u(9), Date.now(), 'cli', Date.now() + 1000);
  host();
  await sessions.returnToChat(id, { noResume: true });
  expect(notices(id)).toEqual([]);
});

it('points to what was written when a tab is closed and its CLI was never seen', async () => {
  setup(); const id = await chat(); await sessions.pauseForHandoff(id, 't1'); sessions.terminalPerson('t1'); write(u(7), Date.now());
  await sessions.returnToChat(id, { terminalClosed: true });
  expect(notices(id)).toContain('The terminal also used another conversation');
  expect(await offer(id)).toMatchObject({ offer: true, items: [{ id: u(7) }] });
});
