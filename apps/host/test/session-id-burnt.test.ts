import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AttentionService } from '../src/attention/attention-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { SessionService } from '../src/sessions/session-service.js';
import { decideTerminalLaunch, transcriptFilePath, transcriptFileState, transcriptPermissionMode } from '../src/sessions/transcript-file.js';
import { planLaunch } from '../src/terminal/launch-plan.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

// IDX-375: a provider session id whose transcript file exists but holds no conversation is burnt.
const EMPTY = [
  '{"type":"mode","mode":"bypassPermissions"}', '{"type":"permission-mode","permissionMode":"bypassPermissions"}',
  '{"type":"attachment","attachment":{"type":"hook_success"}}', '{"type":"system","subtype":"init"}', '{"type":"last-prompt","lastPrompt":""}',
].join('\n') + '\n';
const CONVERSATION = EMPTY + '{"type":"user","message":{"role":"user","content":"hello"}}\n{"type":"assistant","message":{"role":"assistant","content":"hi"}}\n';

describe('IDX-375 the launch decision', () => {
  it('file without a conversation -> a new id; with one -> resume; no file -> start under the same id', () => {
    expect(decideTerminalLaunch('empty', false)).toBe('start-new-id');
    expect(decideTerminalLaunch('empty', true)).toBe('start-new-id');
    expect(decideTerminalLaunch('conversation', false)).toBe('resume');
    expect(decideTerminalLaunch('none', false)).toBe('start-same-id');
    expect(decideTerminalLaunch('none', true)).toBe('resume'); // the SDK knows it where we did not look
  });
});

describe('IDX-375 transcriptFileState and the terminal handoff', () => {
  let env: TestEnv;
  let cfg: string;
  let sessions: SessionService;
  afterEach(async () => { vi.unstubAllEnvs(); await sessions?.stopAll(); env?.cleanup(); if (cfg) rmSync(cfg, { recursive: true, force: true }); });

  const setup = () => {
    env = makeTestEnv();
    cfg = mkdtempSync(join(tmpdir(), 'idx-cfg-'));
    vi.stubEnv('CLAUDE_CONFIG_DIR', cfg);
    const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
    const projects = new ProjectService(env.deps);
    sessions = new SessionService({
      ...env.deps, projects, profiles, attention: new AttentionService(env.deps),
      claudeSessions: { listSessions: (async () => []) as never, getSessionInfo: (async () => undefined) as never, getSessionMessages: (async () => []) as never },
      drivers: { claude: (id) => new FakeDriver(id, { now: env.deps.now }) },
    });
    sessions.setHandoffTerminals({ close: () => {}, has: () => true });
    return { projectId: projects.create({ path: env.root }).id };
  };
  const chatWithId = async (projectId: string, id: string) => {
    const s = await sessions.create({ projectId, kind: 'claude', deferStart: true });
    (sessions as unknown as { update(i: string, p: { providerSessionId: string }): unknown }).update(s.id, { providerSessionId: id });
    return s;
  };
  const writeTranscript = (id: string, body: string) => {
    const file = transcriptFilePath(cfg, realpathSync(env.root), id);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, body);
    return file;
  };

  it('reads the three states from the file itself', async () => {
    setup();
    expect(await transcriptFileState(cfg, env.root, 'a')).toBe('none');
    writeTranscript('b', EMPTY);
    expect(await transcriptFileState(cfg, env.root, 'b')).toBe('empty');
    writeTranscript('c', CONVERSATION);
    expect(await transcriptFileState(cfg, env.root, 'c')).toBe('conversation');
  });

  it('an id whose file holds no conversation is burnt: a new id, started fresh, the old id left alone', async () => {
    const { projectId } = setup();
    const old = '0473749d-1bea-40bc-9b7d-d879e7a540a3';
    const file = writeTranscript(old, EMPTY);
    const s = await chatWithId(projectId, old);
    const t = await sessions.pauseForHandoff(s.id, 'term-1');
    expect(t.fresh).toBe(true);
    expect(t.providerSessionId).not.toBe(old);
    expect(t.providerSessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(sessions.get(s.id).providerSessionId).toBe(t.providerSessionId);
    expect(existsSync(file)).toBe(true); // never touched
    const plan = await planLaunch({ terminalId: 'term-1', projectId, cwd: env.root, cols: 80, rows: 24, launch: { type: 'claude-handoff', sessionId: s.id } },
      { pauseChatForHandoff: async () => t });
    expect(plan.launchLine).toContain(`--session-id ${t.providerSessionId}`);
    expect(plan.launchLine).not.toContain(old);
  });

  it('a transcript with a conversation still resumes under the same id', async () => {
    const { projectId } = setup();
    const id = '11111111-2222-3333-4444-555555555555';
    writeTranscript(id, CONVERSATION);
    const s = await chatWithId(projectId, id);
    const t = await sessions.pauseForHandoff(s.id, 'term-1');
    expect(t.fresh).toBeUndefined();
    expect(t.providerSessionId).toBe(id);
    expect(sessions.get(s.id).providerSessionId).toBe(id);
  });

  it('IDX-178: the last permission-mode line is the mode; unknown, cut or missing gives null', async () => {
    setup();
    const line = (m: string) => `{"type":"permission-mode","permissionMode":"${m}"}\n`;
    expect(await transcriptPermissionMode(cfg, env.root, 'none')).toBeNull();
    writeTranscript('m1', EMPTY + line('plan') + CONVERSATION + line('acceptEdits'));
    expect(await transcriptPermissionMode(cfg, env.root, 'm1')).toBe('accept-edits');
    writeTranscript('m2', line('plan') + line('martian') + '{"type":"permission-mode","permissionMode":"by');
    expect(await transcriptPermissionMode(cfg, env.root, 'm2')).toBe('plan');
    writeTranscript('m3', '{"type":"user","message":{"role":"user","content":"permission-mode"}}\n');
    expect(await transcriptPermissionMode(cfg, env.root, 'm3')).toBeNull();
    for (const [cli, idx] of [['default', 'ask'], ['plan', 'plan'], ['auto', 'auto'], ['dontAsk', 'dont-ask'], ['bypassPermissions', 'bypass']] as const) {
      writeTranscript('m4', line(cli));
      expect(await transcriptPermissionMode(cfg, env.root, 'm4')).toBe(idx);
    }
  });

  it('IDX-178: Return to chat shows the mode the terminal ended in (Shift+Tab); no mode line keeps the chat mode', async () => {
    const { projectId } = setup();
    const id = '33333333-2222-3333-4444-555555555555';
    writeTranscript(id, CONVERSATION + '{"type":"permission-mode","permissionMode":"plan"}\n');
    const s = await chatWithId(projectId, id);
    expect(sessions.get(s.id).permissionMode).not.toBe('plan');
    await sessions.pauseForHandoff(s.id, 'term-1');
    const back = await sessions.returnToChat(s.id);
    expect(back.permissionMode).toBe('plan');
    expect(sessions.get(s.id).permissionMode).toBe('plan');
    // No handoff, no read-back; a file without a mode line changes nothing.
    const id2 = '44444444-2222-3333-4444-555555555555';
    writeTranscript(id2, CONVERSATION.replace(/.*permission-mode.*\n/, ''));
    const s2 = await chatWithId(projectId, id2);
    const before = sessions.get(s2.id).permissionMode;
    await sessions.pauseForHandoff(s2.id, 'term-2');
    expect((await sessions.returnToChat(s2.id)).permissionMode).toBe(before);
  });

  it('no file at all: start under the same id', async () => {
    const { projectId } = setup();
    const id = '99999999-2222-3333-4444-555555555555';
    const s = await chatWithId(projectId, id);
    const t = await sessions.pauseForHandoff(s.id, 'term-1');
    expect(t).toMatchObject({ fresh: true, providerSessionId: id });
  });

  it('Start this chat over: a new id on the same chat (title and settings kept), then the terminal starts it fresh', async () => {
    const { projectId } = setup();
    const id = '22222222-2222-3333-4444-555555555555';
    const s = await chatWithId(projectId, id);
    const before = sessions.get(s.id);
    const after = await sessions.startOver(s.id);
    expect(after.providerSessionId).not.toBe(id);
    expect(after).toMatchObject({ id: s.id, title: before.title, projectId, kind: 'claude' });
    const t = await sessions.pauseForHandoff(s.id, 'term-1');
    expect(t).toMatchObject({ fresh: true, providerSessionId: after.providerSessionId });
  });

  it('IDX-178: a bypass question still on screen needs you and does not take the mode', async () => {
    const { projectId } = setup();
    const id = '55555555-2222-3333-4444-555555555555';
    writeTranscript(id, CONVERSATION + '{"type":"permission-mode","permissionMode":"bypassPermissions"}\n');
    const s = await chatWithId(projectId, id);
    sessions.setHandoffTerminals({ close: () => {}, has: () => true, text: () => 'Bypass Permissions mode\nYes, I accept\nNo, exit' });
    await sessions.pauseForHandoff(s.id, 'term-bypass');
    const back = await sessions.returnToChat(s.id);
    expect(back.permissionMode).not.toBe('bypass');
    expect(back.status).toBe('needs_you');
  });
});

describe('IDX-178 Gemini mode on Return to chat', () => {
  let env: TestEnv;
  let sessions: SessionService;
  afterEach(async () => { await sessions?.stopAll(); env?.cleanup(); });

  it('reads yolo from the session file when the screen does not name a mode', async () => {
    env = makeTestEnv();
    const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
    const projects = new ProjectService(env.deps);
    sessions = new SessionService({
      ...env.deps, home: env.root, projects, profiles, attention: new AttentionService(env.deps),
      drivers: { gemini: (id) => new FakeDriver(id, { now: env.deps.now, kind: 'gemini' }) },
    });
    sessions.setHandoffTerminals({ close: () => {}, has: () => true, text: () => '' });
    const projectId = projects.create({ path: env.root }).id;
    const s = await sessions.create({ projectId, kind: 'gemini', deferStart: true });
    const uuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    (sessions as unknown as { update(i: string, p: { providerSessionId: string }): unknown }).update(s.id, { providerSessionId: `gemini:${uuid}` });
    const cwd = realpathSync(env.root);
    const dir = join(env.root, '.gemini', 'tmp', 'proj', 'chats');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(env.root, '.gemini', 'projects.json'), JSON.stringify({ projects: { [cwd]: 'proj' } }));
    writeFileSync(join(env.root, '.gemini', 'tmp', 'proj', '.project_root'), cwd);
    writeFileSync(join(dir, 'session-1-aaaaaaaa.jsonl'), `{"sessionId":"${uuid}"}\n[MODE_UPDATE] plan\n[MODE_UPDATE] yolo\n`);
    await sessions.pauseForHandoff(s.id, 'term-g');
    const back = await sessions.returnToChat(s.id);
    expect(back.permissionMode).toBe('bypass');
  });

  it('an Always allow question still on screen needs you and does not take Bypass', async () => {
    env = makeTestEnv();
    const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
    const projects = new ProjectService(env.deps);
    sessions = new SessionService({
      ...env.deps, home: env.root, projects, profiles, attention: new AttentionService(env.deps),
      drivers: { gemini: (id) => new FakeDriver(id, { now: env.deps.now, kind: 'gemini' }) },
    });
    const choice = 'Allow once\nAllow for this session\nNo, suggest changes (esc)\nYOLO mode';
    sessions.setHandoffTerminals({ close: () => {}, has: () => true, text: () => choice });
    const projectId = projects.create({ path: env.root }).id;
    const s = await sessions.create({ projectId, kind: 'gemini', deferStart: true, permissionMode: 'ask' });
    (sessions as unknown as { update(i: string, p: { providerSessionId: string }): unknown }).update(s.id, { providerSessionId: 'gemini:cccccccc-bbbb-cccc-dddd-eeeeeeeeeeee' });
    await sessions.pauseForHandoff(s.id, 'term-choice');
    const back = await sessions.returnToChat(s.id);
    expect(back.permissionMode).not.toBe('bypass');
    expect(back.status).toBe('needs_you');
  });

  it('a YOLO mode line on the screen is Bypass', async () => {
    env = makeTestEnv();
    const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
    const projects = new ProjectService(env.deps);
    sessions = new SessionService({
      ...env.deps, home: env.root, projects, profiles, attention: new AttentionService(env.deps),
      drivers: { gemini: (id) => new FakeDriver(id, { now: env.deps.now, kind: 'gemini' }) },
    });
    sessions.setHandoffTerminals({ close: () => {}, has: () => true, text: () => 'YOLO mode' });
    const projectId = projects.create({ path: env.root }).id;
    const s = await sessions.create({ projectId, kind: 'gemini', deferStart: true });
    (sessions as unknown as { update(i: string, p: { providerSessionId: string }): unknown }).update(s.id, { providerSessionId: 'gemini:bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee' });
    await sessions.pauseForHandoff(s.id, 'term-g');
    expect((await sessions.returnToChat(s.id)).permissionMode).toBe('bypass');
  });
});
