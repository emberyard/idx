import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CHAT_LIST } from '#config';
import { makeSession } from '../test/fixtures';
import { IDLE_RULE, type IdleFacts } from '../store/idleHide';
import { helperLeaves } from './helperLeave';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const facts = (o: Partial<IdleFacts> = {}): IdleFacts => ({ now: NOW, idleMs: 24 * HOUR, quietMs: 72 * HOUR, busy: new Set(), front: new Set(), waiting: new Set(), unread: new Set(), kept: () => undefined, draft: () => false, ...o });
const helper = (ago: number, more = {}) => makeSession({ id: 'w', projectId: 'p', createdAt: NOW - ago, lastEventAt: NOW - ago, lastActivityAt: NOW - ago, ...more });

describe('ticket 2022: a finished helper chat leaves the list under its chat', () => {
  beforeEach(() => { IDLE_RULE.on = true; });
  afterEach(() => { IDLE_RULE.on = false; });
  it('leaves an hour after its last activity, not before', () => {
    expect(helperLeaves(helper(2 * 24 * HOUR), 'quiet', facts())).toBe(true);
    expect(helperLeaves(helper(CHAT_LIST.helperHideMs - 1000), 'quiet', facts())).toBe(false);
  });
  it('stays while anything is still going on or yours to see', () => {
    const old = helper(2 * 24 * HOUR);
    expect(helperLeaves(old, 'working', facts())).toBe(false);
    expect(helperLeaves(old, 'needs', facts())).toBe(false);
    for (const f of [{ unread: new Set(['w']) }, { front: new Set(['w']) }, { waiting: new Set(['w']) }, { busy: new Set(['w']) }, { draft: () => true }, { busy: null }]) expect(helperLeaves(old, 'quiet', facts(f))).toBe(false);
    expect(helperLeaves(helper(2 * 24 * HOUR, { pinned: true }), 'quiet', facts())).toBe(false);
  });
  it('a failed one stays as long as any idle chat', () => {
    expect(helperLeaves(helper(2 * HOUR), 'failed', facts())).toBe(false);
    expect(helperLeaves(helper(2 * 24 * HOUR), 'failed', facts())).toBe(true);
  });
});
