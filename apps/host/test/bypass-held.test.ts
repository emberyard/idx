import { afterEach, describe, expect, it } from 'vitest';
import type { HostSettings } from '@idx/protocol/schemas';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { ApprovalService } from '../src/approvals/approval-service.js';
import type { SessionService } from '../src/sessions/session-service.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/** IDX-739 through the real session service: a Bypass chat's held request is a card that says why; the rest runs with no card. */
let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

function setup() {
  const store: Partial<HostSettings> = {};
  let sessions: SessionService | null = null;
  const approvals = new ApprovalService({
    now: () => Date.now(), log: () => {}, home: '/Users/nobody', file: null,
    settings: new (class { get(): HostSettings { return { sandboxCleanupDays: 14, ...store } as HostSettings; } set(p: Partial<HostSettings>): HostSettings { Object.assign(store, p); return this.get(); } })(), // a method that reads `this`, like SettingsService
    session: (id) => { const s = sessions?.get(id); return s ? { cwd: env.root, mode: s.permissionMode ?? 'ask', projectId: s.projectId } : undefined; },
    allow: async () => {},
  });
  env = makeSessionEnv({ approvals } as never);
  sessions = env.sessions;
  return { store, approvals };
}

describe('IDX-739 Bypass held list in the session service', () => {
  it('allowed: answered at once (a row only for non-trivial ones); held: a card with "held" and the reason', async () => {
    setup();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', permissionMode: 'bypass' });
    const d = env.lastDriver();
    d.requestPermission({ id: 'ok', tool: 'Bash', input: { command: 'pnpm test' } });
    d.requestPermission({ id: 'net', tool: 'Bash', input: { command: 'curl -sS https://x.dev' } });
    d.requestPermission({ id: 'pub', tool: 'Bash', input: { command: 'npm publish' } });
    await new Promise((r) => setTimeout(r, 20));
    const answered = d.calls.filter((c) => c.method === 'answerPermission').map((c) => c.args[0]);
    expect(answered).toEqual(['ok', 'net']);
    const view = env.sessions.messages(s.id);
    expect(view.pendingPermissions.map((p) => p.id)).toEqual(['pub']);
    expect(view.pendingPermissions[0]!.held).toMatchObject({ key: 'publish:npm publish', reason: expect.stringMatching(/publishes/) });
    const notes = view.messages.flatMap((m) => m.parts).filter((p) => p.type === 'notice' && p.title === 'Allowed by Bypass');
    expect(notes).toHaveLength(1); // curl, not the plain test run
    // ticket 824: the row carries the whole command and the verdict the app recorded
    expect(notes[0]).toMatchObject({ approval: { command: 'curl -sS https://x.dev', level: expect.stringMatching(/^(safe|caution|serious)$/), reason: expect.any(String) } });
    expect(env.sessions.get(s.id).status).toBe('needs_you');
  });

  it('the third Allow of one kind adds one offer row; Yes stores it and the next one runs', async () => {
    const { store } = setup();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', permissionMode: 'bypass' });
    const d = env.lastDriver();
    for (const id of ['a', 'b', 'c']) {
      d.requestPermission({ id, tool: 'Bash', input: { command: 'vercel deploy --prod' } });
      await env.sessions.answerPermission(s.id, id, 'allow');
    }
    const offerMsg = env.sessions.messages(s.id).messages.find((m) => m.parts.some((p) => p.type === 'notice' && p.bypassOffer));
    expect(offerMsg).toBeDefined();
    const part = offerMsg!.parts[0]!;
    expect(part.type === 'notice' && part.bypassOffer).toMatchObject({ key: 'publish:vercel deploy', projectId: env.projectId });
    expect(part.type === 'notice' && part.title).toBe(BYPASS_HELD.copy.offer('Publish or deploy: vercel deploy', part.type === 'notice' ? part.bypassOffer!.project : ''));
    expect(env.sessions.answerBypassOffer(s.id, offerMsg!.id, true)).toBe(true);
    expect(env.sessions.answerBypassOffer(s.id, offerMsg!.id, false)).toBe(false); // once
    expect(store.approvalBypassAllowed).toEqual({ [env.projectId]: ['publish:vercel deploy'] });
    const after = env.sessions.messages(s.id).messages.find((m) => m.id === offerMsg!.id)!.parts[0]!;
    expect(after.type === 'notice' && after.bypassOffer?.answer).toBe('yes');
    d.requestPermission({ id: 'd', tool: 'Bash', input: { command: 'vercel deploy' } });
    await new Promise((r) => setTimeout(r, 20));
    expect(d.calls.filter((c) => c.method === 'answerPermission').map((c) => c.args[0])).toContain('d');
  });
});
