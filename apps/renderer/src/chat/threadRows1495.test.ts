import { describe, expect, it } from 'vitest';
import { MODELS } from '#config';
import { buildTimeline } from './timeline';
import type { Message } from '../host/rpc';

// ticket 1495: hand-written shapes of the owner's thread (26 Nov). Ids and titles as the Claude adapter and the host write them.
const msg = (id: string, role: Message['role'], parts: Message['parts'], ts: number): Message => ({ id, sessionId: 's1', role, parts, ts } as Message);
const text = (t: string) => [{ type: 'text', text: t }] as Message['parts'];
const usage = (id: string, ts: number) => msg(id, 'system', [{ type: 'usage', inputTokens: 1, outputTokens: 1, durationMs: 1, costUsd: 0 }] as Message['parts'], ts);
const notice = (id: string, title: string, ts: number, extra: Record<string, unknown> = {}) => msg(id, 'system', [{ type: 'notice', kind: 'info', title, ...extra }] as Message['parts'], ts);

describe('ticket 1495 thread rows', () => {
  it('/model typed in the chat is one quiet line: no bubble, no CLI echo, the app\'s "Model changed to …"', () => {
    const items = buildTimeline([
      msg('u1', 'user', text('hi'), 1), msg('a1', 'assistant', text('hello'), 2), usage('t1', 3),
      msg('u2', 'user', text('/model fable'), 4),
      notice('local:x', 'Set model to fable (claude-fable-5-2)', 5),
      usage('t2', 6),
      notice(`${MODELS.switched.idPrefix}1`, MODELS.switched.title('Fable 5.2', 'Claude Dubmate'), 7, { switchedModel: 'claude-fable-5-2' }),
      msg('u3', 'user', text('carry on'), 8), msg('a3', 'assistant', text('ok'), 9), usage('t3', 10),
    ], false);
    expect(items.some((i) => i.kind === 'user' && i.text === '/model fable')).toBe(false);
    const lines = items.filter((i) => i.kind === 'notice').map((i) => (i.kind === 'notice' ? i.part.title : ''));
    expect(lines.filter((t) => /model/i.test(t))).toEqual([MODELS.switched.title('Fable 5.2', 'Claude Dubmate')]);
  });

  it('a reply to a prompt whose turn closed before any answer is that prompt\'s answer, not "Continued on its own"', () => {
    const items = buildTimeline([
      msg('u1', 'user', text('first'), 1), msg('a1', 'assistant', text('one'), 2),
      msg('u2', 'user', text('sure go for stable release'), 3),
      usage('t1', 4), // the earlier turn's summary landed after the owner's message
      msg('a2', 'assistant', text('The restart had stopped all seven workers.'), 5), usage('t2', 6),
    ], false);
    const reply = items.find((i) => i.kind === 'text' && i.text.startsWith('The restart'));
    expect(reply && 'lead' in reply ? reply.lead?.self : undefined).toBeUndefined();
  });

  it('a turn Claude really began on its own (after a finished, answered turn) still says so', () => {
    const items = buildTimeline([
      msg('u1', 'user', text('first'), 1), msg('a1', 'assistant', text('one'), 2), usage('t1', 3),
      msg('a2', 'assistant', text('A background job finished.'), 4), usage('t2', 5),
    ], false);
    const reply = items.find((i) => i.kind === 'text' && i.text.startsWith('A background'));
    expect(reply && 'lead' in reply ? reply.lead?.self : undefined).toBe(true);
  });
});
