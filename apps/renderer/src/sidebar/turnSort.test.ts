import { describe, expect, it } from 'vitest';
import { makeAttention, makeProfile, makeSession } from '../test/fixtures';
import { sortByTurn, turnRank, turnRanks } from './turnSort';

const profiles = [makeProfile({ id: 'personal' })];
const mk = (id: string, o: Parameters<typeof makeSession>[0]) => makeSession({ id, ...o });

describe('Your turn first (IDX-599)', () => {
  const sessions = {
    idle: mk('idle', { status: 'idle' }),
    working: mk('working', { status: 'working' }),
    done: mk('done', { status: 'done', providerSessionId: 'x' }),
    err: mk('err', { status: 'error' }),
    ask: mk('ask', { status: 'needs_you' }),
    quest: mk('quest', { status: 'needs_you' }),
  };
  const attention = [makeAttention({ sessionId: 'ask', kind: 'permission' }), makeAttention({ sessionId: 'quest', kind: 'question' }), makeAttention({ sessionId: 'err', kind: 'error' })];
  const ids = ['idle', 'working', 'done', 'err', 'quest', 'ask'];

  it('orders approval, question, error, finished, then AI working, then the rest; recency order kept inside a rank', () => {
    const rank = turnRanks(ids, { sessions, attention, profiles }, {});
    expect(sortByTurn(ids, rank)).toEqual(['ask', 'quest', 'err', 'done', 'working', 'idle']);
  });
  it('is stable: equal ranks keep the order given', () => {
    expect(sortByTurn(['b', 'a', 'c'], () => 1)).toEqual(['b', 'a', 'c']);
  });
  it('an unknown chat ranks last and a shell (no AI) has no turn', () => {
    expect(turnRank(null)).toBeGreaterThan(turnRank({ turn: 'idle' } as never));
    const rank = turnRanks(['gone'], { sessions: {}, attention: [], profiles }, {});
    expect(rank('gone')).toBe(turnRank(null));
  });
});
