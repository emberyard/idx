import { describe, expect, it } from 'vitest';
import { makeMessage } from '../test/fixtures';
import { contextUpdating, latestContext } from './timeline';

/** ticket 1608: after a fresh start the meter shows the new conversation, never the old one's share. */
const ctx = (id: string, pct: number, ts: number) => makeMessage({ id, role: 'system', ts, parts: [{ type: 'context', usedTokens: pct * 10, maxTokens: 1000, percentage: pct }] });
const fresh = makeMessage({ id: 'fresh:1', role: 'system', ts: 20, parts: [{ type: 'notice', kind: 'info', title: 'Fresh start', detail: 'brief', fresh: { reason: 'share', at: 20, delivered: false } }] });

describe('context meter and a fresh start', () => {
  it('before the divider the old reading counts', () => {
    expect(latestContext([ctx('c1', 55, 10)])?.percentage).toBe(55);
  });
  it('after the divider the old reading is dropped and the meter says updating, until the new conversation reports', () => {
    const msgs = [ctx('c1', 55, 10), fresh];
    expect(latestContext(msgs)).toBeNull();
    expect(contextUpdating(msgs)).toBe(true);
    const next = [...msgs, ctx('c2', 4, 30)];
    expect(latestContext(next)?.percentage).toBe(4);
    expect(contextUpdating(next)).toBe(false);
  });
  it('an ordinary info notice leaves the reading alone', () => {
    const plain = makeMessage({ id: 'n1', role: 'system', ts: 20, parts: [{ type: 'notice', kind: 'info', title: 'hello' }] });
    expect(latestContext([ctx('c1', 55, 10), plain])?.percentage).toBe(55);
  });
});
