import { CLOSE_MANY } from '#config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLabsStore } from '../store/labs';
import { getPreloadMock as pm } from '../test/preloadMock';
import type { Mock } from 'vitest';

const bm = () => pm().browser as unknown as Record<'onState' | 'openTab' | 'closeTab', Mock>;
import { closeHelpersFor, forgetHelpers, helperCount, openPageForChat } from './helpers';

const lab = (state: 'on' | 'off') => ({ id: CLOSE_MANY.labId, name: 'Close helper pages with their chat', what: 'w', writes: 'x', since: '0.1.60', ships: 'off' as const, limited: { kind: 'projects' as const }, state, projects: [], cap: null });
const setLab = (state: 'on' | 'off') => useLabsStore.setState({ snapshot: { features: [lab(state)] } as never, load: 'ready' });

/** The Browser panel's tabs as main would report them. */
function tabsNow(ids: string[]) {
  bm().onState.mockImplementation(((_p: string, cb: (s: { tabs: Array<{ id: string }> }) => void) => { cb({ tabs: ids.map((id) => ({ id })) }); return () => undefined; }) as never);
}

beforeEach(() => { forgetHelpers('c1'); forgetHelpers('c2'); });
afterEach(() => useLabsStore.setState({ snapshot: null, load: 'loading' }));

describe('ticket 598: pages the app opened for a chat', () => {
  it('records only a tab the app opened (a reused tab the person already had is never recorded)', async () => {
    tabsNow(['mine']);
    bm().openTab.mockResolvedValueOnce('new1');
    expect(await openPageForChat('p1', 'c1', 'file:///r.html')).toBe('new1');
    expect(helperCount('c1')).toBe(1);
    bm().openTab.mockResolvedValueOnce('mine');
    await openPageForChat('p1', 'c2', 'https://mine/');
    expect(helperCount('c2')).toBe(0);
  });
  it('a failed open records nothing', async () => {
    tabsNow([]);
    bm().openTab.mockResolvedValueOnce(null);
    await openPageForChat('p1', 'c1', 'file:///r.html');
    expect(helperCount('c1')).toBe(0);
  });
  it('switch Off: nothing closes (and the record is dropped, so turning it on later closes no old page)', async () => {
    tabsNow([]); bm().openTab.mockResolvedValueOnce('n1'); await openPageForChat('p1', 'c1', 'file:///r.html');
    setLab('off');
    tabsNow(['n1']);
    expect(await closeHelpersFor('c1')).toBeNull();
    expect(bm().closeTab).not.toHaveBeenCalled();
    setLab('on');
    expect(await closeHelpersFor('c1')).toBeNull();
  });
  it('switch On: closes the pages that are still open, skips one already closed, and Undo opens them again', async () => {
    tabsNow([]); bm().openTab.mockResolvedValueOnce('n1'); await openPageForChat('p1', 'c1', 'file:///a.html');
    tabsNow(['n1']); bm().openTab.mockResolvedValueOnce('n2'); await openPageForChat('p1', 'c1', 'file:///b.html');
    setLab('on');
    tabsNow(['n2', 'person-tab']); // n1 was closed by the person meanwhile
    bm().closeTab.mockClear();
    const r = await closeHelpersFor('c1');
    expect(r?.count).toBe(1);
    expect(bm().closeTab).toHaveBeenCalledTimes(1);
    expect(bm().closeTab).toHaveBeenCalledWith('p1', 'n2');
    expect(bm().closeTab).not.toHaveBeenCalledWith('p1', 'person-tab');
    bm().openTab.mockResolvedValueOnce('n2b');
    r!.undo();
    await vi.waitFor(() => expect(bm().openTab).toHaveBeenLastCalledWith('p1', 'file:///b.html'));
    expect(helperCount('c1')).toBe(1);
  });
});
