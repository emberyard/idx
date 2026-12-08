import { afterEach, describe, expect, it } from 'vitest';
import type { HandoffInfo, ResumeOptions } from '@idx/protocol/driver';
import { AttentionService } from '../../src/attention/attention-service.js';
import { ProfileService } from '../../src/profiles/profile-service.js';
import { ProjectService } from '../../src/projects/project-service.js';
import { FakeDriver } from '../../src/sessions/fake-driver.js';
import { SessionService } from '../../src/sessions/session-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from '../helpers.js';

// IDX-1635 journey: chat <-> terminal handoff under every timing a real CLI can have. IDX-1668 (Back to chat while a turn is being paused
// broke every later send) passed because the fake paused and resumed in zero time, so the two never overlapped. Here pause and resume take
// time, and the person's next move lands at each point inside them.
class Slow extends FakeDriver {
  pauseMs = 0; resumeMs = 0; pauses = 0;
  async pause(): Promise<HandoffInfo> {
    this.pauses++;
    await new Promise((r) => setTimeout(r, this.pauseMs));
    const info: HandoffInfo = { providerSessionId: this.providerSessionId ?? '', command: 'claude', args: [], cwd: this.started?.cwd ?? '' };
    this.events.emit('paused', info);
    return info;
  }
  override async resume(opts: ResumeOptions): Promise<void> {
    await new Promise((r) => setTimeout(r, this.resumeMs));
    return super.resume(opts);
  }
}

let env: TestEnv;
let sessions: SessionService;
afterEach(async () => { await sessions.stopAll(); env.cleanup(); });

function setup(): { made: Slow[]; projectId: string } {
  env = makeTestEnv();
  const made: Slow[] = [];
  sessions = new SessionService({
    ...env.deps, projects: new ProjectService(env.deps), profiles: new ProfileService(env.deps, unlockedSecrets(env.deps)), attention: new AttentionService(env.deps),
    drivers: { claude: (id) => { const d = new Slow(id, { now: env.deps.now }); made.push(d); return d; } },
  });
  return { made, projectId: new ProjectService(env.deps).create({ path: env.root }).id };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('IDX-1635 journey: Terminal then Back to chat, at every moment', () => {
  const durations = [0, 5, 25];
  for (const pauseMs of durations) for (const resumeMs of durations) for (const backAfter of [0, 3, 12, 40]) {
    it(`pause ${pauseMs} ms, resume ${resumeMs} ms, Back to chat after ${backAfter} ms: the chat ends in chat and the next send goes`, async () => {
      const { made, projectId } = setup();
      const s = await sessions.create({ projectId, kind: 'claude' });
      await sessions.send(s.id, { text: 'hello' });
      made[0]!.pauseMs = pauseMs; made[0]!.resumeMs = resumeMs;
      const pausing = sessions.pauseForHandoff(s.id, 'term-1');
      await wait(backAfter);
      await sessions.returnToChat(s.id, { terminalClosed: true });
      await pausing.catch(() => undefined);
      expect(sessions.get(s.id).handoff, 'no terminal holds the chat').toBeUndefined();
      await expect(sessions.send(s.id, { text: 'after' })).resolves.toHaveProperty('messageId');
      // one writer: no CLI is left running beside the one that took the message
      const live = made.filter((d) => d.calls.some((c) => c.method === 'send' || c.method === 'resume') && !d.calls.some((c) => c.method === 'stop'));
      expect(live.length).toBeLessThanOrEqual(1);
    });
  }
});
