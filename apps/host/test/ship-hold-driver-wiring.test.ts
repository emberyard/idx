import { afterEach, describe, expect, it } from 'vitest';
import { ShipStore } from '../src/git/ship-store.js';
import type { ShipHoldCheck } from '@idx/protocol/driver';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/**
 * IDX-1411: a driver that keeps its own "Always allow" memory (the ACP drivers) is handed the chat's ship hold when the session service
 * makes it, so a held `git push` / `gh pr` write always reaches the host as a card. The check reads the stored hold flag on every call.
 */
describe('ship hold handed to a driver', () => {
  let env: SessionEnv | undefined;
  afterEach(() => { env?.cleanup(); env = undefined; });

  it('is the chat\'s own hold: held pushes read it live, other commands and an off hold never match', async () => {
    let check: ShipHoldCheck | undefined;
    const store: { current: ShipStore | null } = { current: null };
    env = makeSessionEnv({
      ship: { get: (id) => store.current?.get(id), remove: (id) => store.current?.remove(id) },
      configure: (d) => { (d as unknown as { setShipHold: (c: ShipHoldCheck) => void }).setShipHold = (c) => { check = c; }; },
    });
    store.current = new ShipStore(env.deps.db);
    const project = env.projects.create({ path: env.root });
    const s = await env.sessions.create({ projectId: project.id, kind: 'claude' });
    expect(check).toBeDefined();
    const push = { command: 'git push origin HEAD' };
    expect(check!('Bash', push)).toBeNull(); // hold off
    store.current.set(s.id, { shipHold: true });
    expect(check!('Bash', push)).not.toBeNull(); // hold on, read live
    expect(check!('Bash', { command: 'gh pr merge 12' })).not.toBeNull();
    expect(check!('Bash', { command: 'git status' })).toBeNull();
    store.current.set(s.id, { shipHold: false });
    expect(check!('Bash', push)).toBeNull();
  });
});
