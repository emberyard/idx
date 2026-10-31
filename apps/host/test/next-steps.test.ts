import { afterEach, describe, expect, it } from 'vitest';
import { LABS, NEXT_STEPS } from '@idx/protocol/config';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/** IDX-401: the host turns a driver's suggestions into `next_steps` events, only for a CLI that offers them and while the Labs switch allows the project. */
let env: SessionEnv | undefined;
afterEach(async () => { await env?.sessions.stopAll(); env?.cleanup(); env = undefined; });

async function chat(allowed: boolean, kind: 'claude' | 'gemini' = 'claude') {
  env = makeSessionEnv({ labs: { allows: (id: string) => allowed && id === NEXT_STEPS.labId } });
  const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
  if (kind !== 'claude') env.deps.db.prepare('UPDATE sessions SET kind = ? WHERE id = ?').run(kind, s.id);
  env.events.length = 0;
  const d = env.lastDriver();
  const steps = () => env!.eventsOf('session.event').map((e) => e.event).filter((e) => e.type === 'next_steps');
  return { s, d, steps };
}

describe('next-step chips: the host (IDX-401)', () => {
  it('is registered, ships Off, and only Claude is listed', () => {
    expect(LABS.features.find((f) => f.id === NEXT_STEPS.labId)).toMatchObject({ name: 'Next-step chips', ships: 'off' });
    expect(NEXT_STEPS.clis).toEqual(['claude']);
  });

  it('broadcasts the suggestion as a transient event and stores nothing', async () => {
    const { s, d, steps } = await chat(true);
    d.events.emit('suggestions', ['  run the tests  ']);
    expect(steps()).toEqual([{ type: 'next_steps', suggestions: ['run the tests'] }]);
    expect(env!.sessions.messages(s.id).messages).toHaveLength(0);
  });

  it('keeps at most maxChips, unique, none empty or over maxChars', async () => {
    const { d, steps } = await chat(true);
    d.events.emit('suggestions', ['a', 'a', '', '   ', 'x'.repeat(NEXT_STEPS.maxChars + 1), 'b', 'c', 'd']);
    expect(steps()).toEqual([{ type: 'next_steps', suggestions: ['a', 'b', 'c'] }]);
    d.events.emit('suggestions', ['', 'y'.repeat(NEXT_STEPS.maxChars + 1)]);
    expect(steps()).toHaveLength(1); // nothing usable: nothing sent
  });

  it('says nothing with the switch Off', async () => {
    const { d, steps } = await chat(false);
    d.events.emit('suggestions', ['run the tests']);
    expect(steps()).toEqual([]);
  });

  it('says nothing for a CLI whose stream offers no suggestions', async () => {
    const { d, steps } = await chat(true, 'gemini');
    d.events.emit('suggestions', ['run the tests']);
    expect(steps()).toEqual([]);
  });
});
