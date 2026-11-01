import { describe, expect, it } from 'vitest';
import { EMPTY_TILES, initialTiles, setDensity } from '@idx/protocol/tiles';
import { acceptTileDelta, resetTileStreamStats, tileStreamStats } from './tileStream';

const delta = { type: 'delta' as const, sessionId: 's', messageId: 'm', kind: 'text' as const, text: 'a' };

describe('tile stream pause (ticket 519)', () => {
  it('drops deltas for Glance and for an unfocused Full tile, and keeps Compact and the focused Full tile', () => {
    resetTileStreamStats();
    let layout = setDensity(setDensity(initialTiles(['a', 'b', 'c'], 'a'), 'a', 'full'), 'b', 'glance');
    expect(acceptTileDelta(delta, 'tiles', layout, 'b')).toBe(false);
    expect(acceptTileDelta(delta, 'tiles', layout, 'c')).toBe(true);
    layout = { ...layout, focus: 'b' };
    expect(acceptTileDelta(delta, 'tiles', layout, 'a')).toBe(false);
    expect(acceptTileDelta(delta, 'tiles', { ...layout, focus: 'a' }, 'a')).toBe(true);
    expect(acceptTileDelta({ ...delta, type: 'status', status: 'working' } as never, 'tiles', layout, 'b')).toBe(true);
    expect(acceptTileDelta(delta, 'chat', EMPTY_TILES, 'a')).toBe(true);
    expect(tileStreamStats.dropped).toBe(2);
    expect(tileStreamStats.kept).toBe(3);
  });
});
