import { DETAILS, LIST_CAPS } from '#config';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Message, Part } from '../host/rpc';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DetailsView } from './DetailsView';
import { detailsMemory } from './detailsMemory';
import { fileTabName, isHashPicture, middleCut } from './openedTabs';

// ticket 1338: the Opened pane has tabs, drawn like the Browser pane's.
const ROOT = '/Users/r/site';
const file = (rel: string) => ({ kind: 'file' as const, id: `${ROOT}/${rel}` });
const HASH1 = file('attachments/4722216a9c0e5b31d8f7a2c4e9b0fb.png');
const HASH2 = file('attachments/9f3c27d1-b84e-60a5-c2f1-d7e3a90b41aa.jpg');
const CODE = file('src/checkout/PaymentSummaryPanel.tsx');

const agentUse = (id: string): Part => ({ type: 'tool_use', id, name: 'Agent', input: { description: id, subagent_type: 'Explore', prompt: `Prompt ${id}` } });
const task = (id: string, status: 'running' | 'completed'): Message => makeMessage({ id: `task:${id}`, role: 'system', parts: [{ type: 'task', taskId: id, toolUseId: id, taskType: 'local_agent', description: id, status, background: true, startedAt: 1 }], ts: 5 });
const msgs = (extra: Message[] = []): Message[] => [
  makeMessage({ id: 'u1', role: 'user', parts: [textPart('go')], ts: 1 }),
  makeMessage({ id: 'a1', role: 'assistant', parts: [agentUse('toolu_A'), agentUse('toolu_B')], ts: 2 }),
  makeMessage({ id: 'tool:AB', role: 'tool', parts: [{ type: 'tool_result', id: 'toolu_A', output: 'Done A', isError: false }, { type: 'tool_result', id: 'toolu_B', output: 'Done B', isError: false }], ts: 3 }),
  task('toolu_A', 'completed'),
  ...extra,
];
/** A third sub-agent starts after the pane is showing. */
const startC = (): Message[] => [makeMessage({ id: 'a2', role: 'assistant', parts: [agentUse('toolu_C')], ts: 6 }), task('toolu_C', 'running')];
const state = (messages: Message[] = msgs()) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: ROOT }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', providerSessionId: 'prov' }) },
  messages: { s1: messages.map((m) => ({ ...m, sessionId: 's1' })) },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
  rightPanel: { open: true, tab: 'details' as const },
});
const tabNames = () => screen.getAllByRole('tab').map((t) => t.textContent);

describe('ticket 1338 item 2: tab names', () => {
  it('a long name is cut in the middle: its start and its extension both show', () => {
    const cut = middleCut('4722216a9c0e5b31d8f7a2c4e9b0fb.png');
    expect(cut.length).toBeLessThanOrEqual(DETAILS.tabNameMaxChars);
    expect(cut.startsWith('4722216')).toBe(true);
    expect(cut.endsWith('…fb.png')).toBe(true);
    expect(middleCut('a.ts')).toBe('a.ts');
    expect(fileTabName(CODE.id, undefined)).toBe(middleCut('PaymentSummaryPanel.tsx'));
  });
  it('only a picture with a code for a name counts as one; word names and code files do not', () => {
    expect(isHashPicture(HASH1.id)).toBe(true);
    expect(isHashPicture(HASH2.id)).toBe(true);
    expect(isHashPicture(`${ROOT}/design/hero-banner-dark-2026.png`)).toBe(false);
    expect(isHashPicture(`${ROOT}/4722216a9c0e5b31d8f7a2c4e9b0fb.ts`)).toBe(false);
  });
  it('code-named pictures show as Picture 1, Picture 2 in the order they were opened; the tooltip has the real path', () => {
    vi.useFakeTimers();
    try {
      detailsMemory.open('s1', HASH2); detailsMemory.open('s1', CODE); detailsMemory.open('s1', HASH1);
      renderWithIdx(<DetailsView projectId="p1" />, { state: state() });
      expect(tabNames()).toEqual(['Picture 1', middleCut('PaymentSummaryPanel.tsx'), 'Picture 2']);
      // The body names it once, the same way.
      expect(screen.getByTestId('item-title')).toHaveTextContent('Picture 2');
      fireEvent.pointerEnter(screen.getAllByRole('tab')[0]!.parentElement!);
      act(() => { vi.advanceTimersByTime(800); });
      expect(screen.getByRole('tooltip')).toHaveTextContent(HASH2.id);
    } finally { vi.useRealTimers(); }
  });
  it('the numbers come back after a restart and are not reused while a picture is open', () => {
    detailsMemory.open('s1', HASH1); detailsMemory.open('s1', HASH2);
    detailsMemory.close('s1', HASH1);
    detailsMemory.open('s1', file('paste-0a1b2c3d4e5f6a7b.png'));
    expect(detailsMemory.get('s1').pictures).toEqual({ [HASH2.id]: 2, [`${ROOT}/paste-0a1b2c3d4e5f6a7b.png`]: 3 });
  });
});

describe('ticket 1338 item 4: no duplicate tabs', () => {
  it('opening an open item brings its tab to the front; a new one goes at the end, in front', async () => {
    detailsMemory.open('s1', CODE); detailsMemory.open('s1', HASH1);
    const { user } = renderWithIdx(<DetailsView projectId="p1" />, { state: state() });
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    act(() => detailsMemory.open('s1', CODE));
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    expect(screen.getAllByRole('tab')[0]).toHaveAttribute('aria-selected', 'true');
    act(() => detailsMemory.open('s1', HASH2));
    expect(screen.getAllByRole('tab')).toHaveLength(3);
    expect(screen.getAllByRole('tab')[2]).toHaveAttribute('aria-selected', 'true');
    // A click on a tab brings it to the front.
    await user.click(screen.getAllByRole('tab')[1]!);
    expect(detailsMemory.get('s1').active).toEqual(HASH1);
  });
});

describe('ticket 1338 item 5: tabs that do not fit', () => {
  it('go under "All tabs N"; the tab in front always stays visible; the list holds every tab', async () => {
    const many = Array.from({ length: 20 }, (_, i) => file(`src/part-${i + 1}.ts`));
    for (const r of many) detailsMemory.open('s1', r);
    const { user } = renderWithIdx(<DetailsView projectId="p1" />, { state: state() });
    const tabs = screen.getAllByRole('tab');
    expect(tabs.length).toBeLessThanOrEqual(LIST_CAPS.tabStrip);
    expect(tabs.at(-1)).toHaveTextContent('part-20.ts');
    expect(tabs.at(-1)).toHaveAttribute('aria-selected', 'true');
    const all = screen.getByTestId('opened-all-tabs');
    expect(all).toHaveTextContent(DETAILS.copy.allTabs(20));
    await user.click(all);
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitemcheckbox').length + within(menu).queryAllByRole('menuitem').length).toBe(20);
    await user.click(within(menu).getByText('part-3.ts'));
    expect(detailsMemory.get('s1').active).toEqual(many[2]);
    expect(screen.getAllByRole('tab').some((t) => t.textContent === 'part-3.ts' && t.getAttribute('aria-selected') === 'true')).toBe(true);
  });
});

describe('ticket 1338 item 6: keys', () => {
  it('] and [ move to the next and previous tab, W closes the one in front, arrows move along the row', () => {
    detailsMemory.open('s1', CODE); detailsMemory.open('s1', HASH1); detailsMemory.open('s1', HASH2);
    renderWithIdx(<DetailsView projectId="p1" />, { state: state() });
    const panel = screen.getByTestId('details-panel');
    fireEvent.keyDown(panel, { key: ']' });
    expect(detailsMemory.get('s1').active).toEqual(CODE);
    fireEvent.keyDown(panel, { key: '[' });
    expect(detailsMemory.get('s1').active).toEqual(HASH2);
    fireEvent.keyDown(screen.getAllByRole('tab')[2]!, { key: 'ArrowLeft' });
    expect(detailsMemory.get('s1').active).toEqual(HASH1);
    fireEvent.keyDown(panel, { key: 'w' });
    expect(detailsMemory.tabs('s1')).toEqual([CODE, HASH2]);
  });
});

describe('ticket 1338 item 7: the last tab', () => {
  it('closing it shows the pane\'s empty state; the pane stays open', async () => {
    detailsMemory.open('s1', CODE);
    const { user, store } = renderWithIdx(<DetailsView projectId="p1" />, { state: state() });
    await user.click(screen.getByRole('button', { name: `${DETAILS.copy.closeItem}: ${middleCut('PaymentSummaryPanel.tsx')}` }));
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(screen.getByText(DETAILS.copy.empty)).toBeInTheDocument();
    expect(store.getState().rightPanel.open).toBe(true);
  });
});

describe('ticket 1338 item 9: Follow', () => {
  const AG = (id: string) => ({ kind: 'agent' as const, id });
  it('on: the running item opens as a tab and comes to the front; off: it opens behind the front tab', () => {
    detailsMemory.open('c1', CODE);
    detailsMemory.setFollow('c1', true);
    expect(detailsMemory.followTo('c1', AG('toolu_X'))).toBe(true);
    expect(detailsMemory.get('c1')).toMatchObject({ tabs: [CODE, AG('toolu_X')], active: AG('toolu_X') });
    detailsMemory.setFollow('c1', false);
    expect(detailsMemory.followTo('c1', AG('toolu_Y'))).toBe(true);
    expect(detailsMemory.get('c1')).toMatchObject({ tabs: [CODE, AG('toolu_X'), AG('toolu_Y')], active: AG('toolu_X') });
    // Already open: nothing changes.
    expect(detailsMemory.followTo('c1', AG('toolu_Y'))).toBe(false);
  });
  it('with Follow off, a sub-agent that starts while the pane shows opens as a background tab that glows briefly', () => {
    vi.useFakeTimers();
    try {
      detailsMemory.open('s1', CODE);
      const { store } = renderWithIdx(<DetailsView projectId="p1" />, { state: state() });
      act(() => { (store as unknown as { setState: (p: unknown) => void }).setState({ messages: { s1: msgs(startC()).map((m) => ({ ...m, sessionId: 's1' })) } }); });
      act(() => { vi.advanceTimersByTime(100); });
      const tabs = screen.getAllByRole('tab');
      expect(tabs).toHaveLength(2);
      expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
      const wrap = tabs[1]!.closest('[data-details-tab]')!;
      expect(wrap).toHaveAttribute('data-tab-flash');
      act(() => { vi.advanceTimersByTime(5000); });
      expect(wrap).not.toHaveAttribute('data-tab-flash');
    } finally { vi.useRealTimers(); }
  });
  it('with Follow on, it opens as a tab and comes to the front', () => {
    detailsMemory.open('s1', CODE);
    detailsMemory.setFollow('s1', true);
    const { store } = renderWithIdx(<DetailsView projectId="p1" />, { state: state() });
    act(() => { (store as unknown as { setState: (p: unknown) => void }).setState({ messages: { s1: msgs(startC()).map((m) => ({ ...m, sessionId: 's1' })) } }); });
    expect(detailsMemory.get('s1').active).toEqual({ kind: 'agent', id: 'toolu_C' });
    expect(screen.getAllByRole('tab')[1]).toHaveAttribute('aria-selected', 'true');
  });
});
