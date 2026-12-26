import { MODEL_PICKS } from '@idx/protocol/model-picks';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MODEL_MENU, RENDERER } from '#config';
import { toggleStar, setModelMark } from '../composer/switcher/stars';
import { usePrefs } from '../theme/prefs';
import { startModelPicksFeed, useHostPicks } from './modelPicks';

/** ticket 2057: the one-time import of the window's stars and marks into the host, and the fallback when the host cannot take them. */
type Picks = { starred: Record<string, string[]>; marks: Record<string, boolean>; imported: boolean };

function host(start: Picks = { starred: {}, marks: {}, imported: false }, o: { old?: boolean } = {}) {
  let held = structuredClone(start);
  const calls: string[] = [];
  let down = o.old ?? false;
  const call = vi.fn(async (method: string, params: Record<string, unknown>) => {
    calls.push(method);
    if (down) throw new Error('unknown method');
    if (method === 'modelPicks.import') {
      const more = params as unknown as Picks;
      for (const [agent, ids] of Object.entries(more.starred)) held.starred[agent] = [...new Set([...(held.starred[agent] ?? []), ...ids])];
      held = { ...held, marks: { ...more.marks, ...held.marks }, imported: true };
    }
    if (method === 'modelPicks.setStar') {
      const { agent, model, on } = params as { agent: string; model: string; on: boolean };
      held.starred[agent] = on ? [model, ...(held.starred[agent] ?? []).filter((x) => x !== model)] : (held.starred[agent] ?? []).filter((x) => x !== model);
    }
    if (method === 'modelPicks.setMark') {
      const { agent, model, mark } = params as { agent: string; model: string; mark: boolean };
      held.marks[`${agent}:${model}`] = mark;
    }
    return structuredClone(held);
  });
  return { client: { call, on: () => () => undefined } as never, calls, held: () => held, up: () => { down = false; } };
}

const KEPT = { starredModels: { claude: ['opus', 'sonnet'] }, uncensoredMarks: { 'opencode:venice/x': true } };

beforeEach(() => {
  localStorage.clear();
  useHostPicks.setState({ value: null });
  usePrefs.setState(structuredClone(KEPT));
});

describe('favourite models: the one-time import (ticket 2057)', () => {
  it('hands the window’s stars and marks over as a union, once, and leaves the old value as it was', async () => {
    const h = host({ starred: { claude: ['haiku'] }, marks: {}, imported: false });
    const feed = startModelPicksFeed(h.client);
    await feed.ready;
    expect(h.held().starred.claude).toEqual(['haiku', 'opus', 'sonnet']);
    expect(h.held().marks).toEqual({ 'opencode:venice/x': true });
    expect(usePrefs.getState().starredModels).toEqual(KEPT.starredModels);
    toggleStar('claude', 'opus');
    await vi.waitFor(() => expect(h.held().starred.claude).toEqual(['haiku', 'sonnet']));
    expect(usePrefs.getState().starredModels).toEqual(KEPT.starredModels);
    feed.off();
    // The next start imports nothing: the removed star stays removed.
    const again = startModelPicksFeed(h.client);
    await again.ready;
    expect(h.calls.filter((c) => c === 'modelPicks.import')).toHaveLength(1);
    expect(useHostPicks.getState().value?.starred.claude).toEqual(['haiku', 'sonnet']);
    again.off();
  });

  it('a host that lost the list gets the window’s copy again', async () => {
    localStorage.setItem(RENDERER.storage.picksImported, 'true');
    const h = host();
    const feed = startModelPicksFeed(h.client);
    await feed.ready;
    expect(h.held().starred.claude).toEqual(['opus', 'sonnet']);
    feed.off();
  });

  it('an older host: the window keeps working from its own value, and nothing is marked as handed over', async () => {
    const h = host(undefined, { old: true });
    const feed = startModelPicksFeed(h.client);
    await feed.ready;
    toggleStar('claude', 'sonnet');
    toggleStar('claude', 'fable');
    setModelMark('opencode', 'venice/x', null);
    expect(usePrefs.getState().starredModels.claude).toEqual(['fable', 'opus']);
    expect(usePrefs.getState().uncensoredMarks).toEqual({});
    expect(localStorage.getItem(RENDERER.storage.picksImported)).toBeNull();
    feed.off();
    // The host is updated: the union plus what was changed meanwhile, so a removed star does not come back.
    const newer = host({ starred: { claude: ['sonnet'] }, marks: { 'opencode:venice/x': true }, imported: false });
    const next = startModelPicksFeed(newer.client);
    await next.ready;
    expect(newer.held().starred.claude).toEqual(['fable', 'opus']);
    next.off();
  });

  it('the Mac’s cap on stars is the host’s', () => {
    expect(MODEL_MENU.copy.pinnedMax).toBe(MODEL_PICKS.starsPerAgent);
  });
});
