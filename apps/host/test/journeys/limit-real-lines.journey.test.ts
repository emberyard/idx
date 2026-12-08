import { readFileSync, rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { LIMIT_SIM_LINES, type LimitStep } from '@idx/protocol/config-limit-continue';
import { makeSessionEnv, type SessionEnv } from '../session-env.js';

// IDX-1635 journey: the sentences the REAL Claude CLI printed, run through the host the way a chat meets them (agent prints it, turn ends in
// error, host writes the notice, limit service decides). Before this, the simulator only knew whole-account sentences, so a one-model cap
// (IDX-1661) had no test until the owner hit it.
interface Line { id: string; class: 'account-window' | 'model-only'; model?: string; text: string }
const { lines } = JSON.parse(readFileSync(new URL('../../../../packages/protocol/fixtures/real-cli/claude-limit-lines.json', import.meta.url), 'utf8')) as { lines: Line[] };

const envs: SessionEnv[] = [];
afterEach(async () => {
  for (const e of envs.splice(0)) { await e.sessions.stopAll(); try { e.cleanup(); } catch { rmSync(e.root, { recursive: true, force: true }); } }
  for (const k of Object.keys(LIMIT_SIM_LINES)) if (k.startsWith('claude real ')) delete LIMIT_SIM_LINES[k];
});

const notices = (env: SessionEnv, id: string) => env.sessions.messages(id, { limit: 80 }).messages.flatMap((m) => m.parts.flatMap((p) => (p.type === 'notice' ? [p] : [])));

describe('IDX-1635 journey: every real limit sentence, through the host', () => {
  for (const l of lines) {
    it(`${l.id}: one limit notice; a one-model cap names the model and never moves the chat to another account`, async () => {
      LIMIT_SIM_LINES[`claude real ${l.id}`] = { text: l.text, spoken: true };
      const box: { steps: LimitStep[] } = { steps: [] };
      const env = makeSessionEnv({ autoReply: true, labs: { allows: (id: string) => id !== 'files.turn-snapshots' }, wireLimit: true, limitSettings: () => ({ limitContinueMode: 'auto', limitFallbackByProject: { [env.projectId]: box.steps } }) });
      envs.push(env);
      const work = await env.profiles.create('claude-subscription', 'Work');
      box.steps = [{ kind: 'account', profileId: work.id }];
      const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
      await env.sessions.send(s.id, { text: `!limit claude real ${l.id}` });
      await env.limitContinue!.flush();
      const found = notices(env, s.id).filter((p) => p.kind === 'limit');
      expect(found, 'exactly one limit notice').toHaveLength(1);
      if (l.class === 'model-only') {
        expect(`${found[0]!.title} ${(found[0] as { detail?: string }).detail ?? ''}`).toContain(l.model!);
        expect(env.sessions.get(s.id).profileId, 'the account\'s other models work: the chat stays on its account').toBe('personal');
      }
    });
  }
});
