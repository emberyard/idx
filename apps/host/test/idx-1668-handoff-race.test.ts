import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HandoffInfo, ResumeOptions } from '@idx/protocol/driver';
import { WORKING_WATCHDOG } from '@idx/protocol/config';
import { AttentionService } from '../src/attention/attention-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { SessionService } from '../src/sessions/session-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

/** A Claude-like fake whose pause and resume can be held open, like a real CLI that is interrupting a turn or starting up. */
class SlowFake extends FakeDriver {
  pauses = 0;
  pauseGate: Promise<void> | null = null;
  resumeGate: Promise<void> | null = null;
  inResume = false;
  async pause(): Promise<HandoffInfo> {
    this.pauses++;
    if (this.pauseGate) await this.pauseGate;
    const info: HandoffInfo = { providerSessionId: this.providerSessionId ?? '', command: 'claude', args: [], cwd: this.started?.cwd ?? '' };
    this.events.emit('paused', info);
    return info;
  }
  override async resume(opts: ResumeOptions): Promise<void> {
    this.inResume = true;
    if (this.resumeGate) await this.resumeGate;
    return super.resume(opts);
  }
}

const gate = (): { p: Promise<void>; open: () => void } => {
  let open = (): void => undefined;
  const p = new Promise<void>((r) => { open = r; });
  return { p, open };
};

let env: TestEnv;
let sessions: SessionService;
afterEach(async () => { await sessions.stopAll(); env.cleanup(); });

function setup(): { made: SlowFake[]; projectId: string } {
  env = makeTestEnv();
  const made: SlowFake[] = [];
  const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
  const projects = new ProjectService(env.deps);
  const attention = new AttentionService(env.deps);
  sessions = new SessionService({
    ...env.deps, projects, profiles, attention,
    drivers: { claude: (id) => { const d = new SlowFake(id, { now: env.deps.now }); made.push(d); return d; } },
  });
  return { made, projectId: projects.create({ path: env.root }).id };
}

describe('IDX-1668: Terminal then Back to chat while a turn runs', () => {
  it('Back to chat during a pause still in progress waits for it: the chat ends back in the chat, never locked to a closed terminal', async () => {
    const { made, projectId } = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    await sessions.send(s.id, { text: 'hello' });
    const g = gate();
    made[0]!.pauseGate = g.p;
    const pausing = sessions.pauseForHandoff(s.id, 'term-1');
    const back = sessions.returnToChat(s.id);
    g.open();
    await pausing;
    await back;
    expect(sessions.get(s.id).handoff).toBeUndefined();
    await expect(sessions.send(s.id, { text: 'after' })).resolves.toHaveProperty('messageId');
  });

  it('opening the terminal while the chat CLI is still starting waits for it, then pauses it (one writer)', async () => {
    const { made, projectId } = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    await sessions.send(s.id, { text: 'hello' });
    await sessions.pauseForHandoff(s.id, 'term-1');
    expect(made[0]!.pauses).toBe(1);
    const g = gate();
    made[0]!.resumeGate = g.p;
    const back = sessions.returnToChat(s.id, { terminalClosed: true });
    await vi.waitFor(() => expect(made[0]!.inResume).toBe(true)); // the resume is now waiting on the CLI
    const again = sessions.pauseForHandoff(s.id, 'term-2');
    g.open();
    await back;
    await again;
    expect(made[0]!.pauses).toBe(2); // the started CLI was paused, not left running beside the terminal
  });

  it('a driver whose state disagrees ("Cannot resume: the chat is running") is replaced once; the next send goes', async () => {
    const { made, projectId } = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    await sessions.send(s.id, { text: 'hello' });
    await sessions.pauseForHandoff(s.id, 'term-1');
    made[0]!.failResume = new Error('Cannot resume: the chat is running');
    await sessions.returnToChat(s.id, { terminalClosed: true });
    await expect(sessions.send(s.id, { text: 'after' })).resolves.toHaveProperty('messageId');
    expect(made.length).toBe(2);
    expect(made[0]!.calls.map((c) => c.method)).toContain('stop');
  });

  it('a Claude chat left Working with no CLI running a turn is settled as cut off by the sweep', async () => {
    const { projectId } = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    await sessions.release(s.id, { force: true });
    env.deps.db.prepare("UPDATE sessions SET status = 'working' WHERE id = ?").run(s.id);
    expect(sessions.sweepWorking()).toEqual([]); // first sight: the grace starts now
    env.tick(WORKING_WATCHDOG.idleGraceMs + 1);
    expect(sessions.sweepWorking()).toEqual([s.id]);
    expect(sessions.get(s.id).status).toBe('error'); // ticket 1921: a lost end with no finished reply is said, not hidden
    expect(sessions.messages(s.id).messages.flatMap((m) => m.parts)).toContainEqual(expect.objectContaining({ type: 'notice', title: WORKING_WATCHDOG.cutOff }));
  });
});
