import { afterEach, describe, expect, it } from 'vitest';
import { CODEX_CLI } from '@idx/protocol/config';
import { channelFor } from '@idx/protocol/working-rules';
import type { PermissionMode, SessionKind } from '@idx/protocol/schemas';
import { OrchestrationService } from '../src/orchestration/orchestration-service.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/**
 * IDX-1587 (hand-off): a Worker starts on every agent the app drives as a chat, through the SAME path (the orchestration service over the real
 * session service), on the fake drivers: it gets the task, the Working rules reach it, it takes a note (with a picture and a file), and its result
 * comes back to the lead. No real CLI runs.
 */
const AGENTS: SessionKind[] = ['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'dsh'];

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

function wire(): { orch: OrchestrationService; lead: string } {
  let orch!: OrchestrationService;
  env = makeSessionEnv({
    agents: AGENTS, autoReply: true, labs: { allows: (id: string) => id === CODEX_CLI.labId }, // only Codex's own Labs switch
     rulesSettings: { sandboxCleanupDays: 0 },
    orchestration: { statusChanged: (id, st) => orch.statusChanged(id, st), isChild: (id) => orch.isChild(id) },
  });
  orch = new OrchestrationService({
    db: env.deps.db, now: env.deps.now, log: () => undefined, lab: () => ({ on: true, cap: 20 }),
    session: (id) => { try { return env.sessions.get(id); } catch { return undefined; } },
    recent: (id, limit) => env.sessions.messages(id, { limit }).messages,
    createChild: (p) => env.sessions.create({ projectId: p.projectId, kind: p.kind, profileId: p.profileId, title: p.title, permissionMode: p.permissionMode as PermissionMode, ...(p.model ? { model: p.model } : {}), ...(p.effort ? { chatOptions: { effort: p.effort } } : {}), meteredConsent: p.meteredConsent }),
    send: (id, text, images) => env.sessions.send(id, { text, ...(images?.length ? { images } : {}) }),
    interrupt: (id) => env.sessions.interrupt(id),
    accounts: () => env.profiles.listPublic().map((p) => ({ id: p.id, label: p.label, provider: p.provider, kind: p.kind, metered: p.metered === true, windows: [] })),
    post: (id, m) => { env.sessions.addRow(id, m); },
    changed: () => undefined,
  });
  return { orch, lead: '' };
}

describe('IDX-1587: a Worker on every agent', () => {
  for (const kind of AGENTS) {
    it(`${kind}: starts, gets the task and the Working rules, takes a note with a picture and a file, and reports a result`, async () => {
      const { orch } = wire();
      const main = await env.sessions.create({ projectId: env.projectId, kind: 'claude', permissionMode: 'accept-edits' });
      const res = await orch.delegate({ mainId: main.id, task: `Task for ${kind}`, cli: kind, effort: 'low', mode: 'plan' });
      expect(res.status).toBe('started');
      const row = (res as { row: { childId: string; sessionId: string } }).row;
      const driver = env.made.find((d) => d.sessionId === row.sessionId)!;
      expect(driver.kind).toBe(kind);
      expect(env.sessions.get(row.sessionId).permissionMode).toBe('plan');
      // the task, and the Working rules: Claude takes them in its system prompt, the others once as hidden context ahead of the first message
      const sends = driver.calls.filter((c) => c.method === 'send').map((c) => c.args[0] as { text: string; context?: string; imagePaths?: string[] });
      expect(sends[0]!.text).toContain(`Task for ${kind}`);
      const rules = env.rules!.pack(env.projectId).text;
      expect(rules.length).toBeGreaterThan(20);
      const channel = channelFor(kind);
      if (channel === 'system-prompt') expect(driver.started?.rulesAppend ?? '').toContain(rules);
      else if (channel === 'first-turn') expect(sends[0]!.context ?? '').toContain(rules);
      else { expect(driver.started?.rulesAppend ?? '').not.toContain(rules); expect(sends[0]!.context ?? '').not.toContain(rules); } // dsh: the agent has no channel for them
      // a note, with a picture and a file
      await orch.note(row.childId, 'One more thing', { images: ['/img/a.png'], files: ['/docs/Spec.pdf'] });
      const second = driver.calls.filter((c) => c.method === 'send').map((c) => c.args[0] as { text: string; imagePaths?: string[] })[1]!;
      expect(second.text).toBe('One more thing\n\n@/docs/Spec.pdf');
      expect(second.imagePaths).toEqual(['/img/a.png']);
      // the result comes back to the lead
      await new Promise((r) => setTimeout(r, 0));
      const done = orch.collect(row.childId);
      expect(done.state).toBe('done');
      expect(done.result?.text).toContain('echo:');
    });
  }
});
