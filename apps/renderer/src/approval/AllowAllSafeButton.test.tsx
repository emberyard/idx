import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALLOW_ALL_SAFE } from '@idx/protocol/config-allow-all-safe';
import type { IdxState } from '../store/store';
import { makePermission, makeSession } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { AllowAllSafeButton, resetAllowAllSafe, useAllowAllSafe, useAllowFailure } from './AllowAllSafeButton';
import { tipOf } from '../test/tooltip';

const safe = { level: 'safe' as const, reason: 'Only reads files' };
const caution = { level: 'caution' as const, reason: 'Edits files' };
const serious = { level: 'serious' as const, reason: 'Deletes files' };

/** Five waiting chats: three Low risk, one Medium, one High, plus one unrated. */
function board(): Partial<IdxState> {
  const mk = (id: string, ts: number, command: string, risk?: typeof safe | typeof caution | typeof serious) =>
    makePermission({ id: `perm-${id}`, sessionId: id, ts, input: { command }, ...(risk ? { risk } : {}) });
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  return {
    projects: { p1: { id: 'p1', name: 'site' } as never },
    sessions: Object.fromEntries(ids.map((id) => [id, makeSession({ id, title: `Chat ${id}` })])),
    permissions: {
      a: [mk('a', 10, 'ls -la', safe)], b: [mk('b', 20, 'cat README.md', safe)], c: [mk('c', 30, 'pnpm test', safe)],
      d: [mk('d', 40, 'npm install left-pad', caution)], e: [mk('e', 50, 'rm -rf build', serious)], f: [mk('f', 60, 'echo unrated')],
    },
  };
}

const answers = (client: { calls: { method: string; params: unknown }[] }) => client.calls.filter((c) => c.method === 'session.answerPermission').map((c) => c.params as { sessionId: string; permissionId: string; decision: string });
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const open = () => fireEvent.click(screen.getByTestId('allow-all-safe'));
const go = () => fireEvent.click(screen.getByTestId('allow-all-safe-go'));

beforeEach(() => { vi.useFakeTimers(); resetAllowAllSafe(); });
afterEach(() => { cleanup(); resetAllowAllSafe(); vi.useRealTimers(); });

describe('IDX-1163 Allow all safe: the button', () => {
  it('shows the count of Low risk requests only, not Medium, High or unrated', () => {
    renderWithIdx(<AllowAllSafeButton />, { state: board() });
    // The label shows the count as a quiet number beside the words; the spoken name says it in full.
    expect(screen.getByTestId('allow-all-safe')).toHaveAttribute('aria-label', ALLOW_ALL_SAFE.copy.button(3));
    expect(screen.getByTestId('allow-all-safe-count')).toHaveTextContent('3');
  });

  it('is absent when nothing is Low risk', () => {
    const s = board();
    s.permissions = { d: s.permissions!['d']!, e: s.permissions!['e']!, f: s.permissions!['f']! };
    renderWithIdx(<AllowAllSafeButton />, { state: s });
    expect(screen.queryByTestId('allow-all-safe')).toBeNull();
  });
});

describe('IDX-1163 Allow all safe: the confirmation', () => {
  it('states the count and lists exactly the Low risk requests, one line each', () => {
    renderWithIdx(<AllowAllSafeButton />, { state: board() });
    open();
    const box = screen.getByTestId('allow-all-safe-confirm');
    expect(within(box).getByText(ALLOW_ALL_SAFE.copy.confirmTitle(3))).toBeInTheDocument();
    const rows = within(box).getAllByTestId('allow-all-safe-item');
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.getAttribute('data-permission'))).toEqual(['perm-a', 'perm-b', 'perm-c']);
    expect(rows[0]).toHaveTextContent('site');
    expect(rows[0]).toHaveTextContent('Chat a');
    expect(rows[0]).toHaveTextContent('ls -la');
    expect(rows[0]!.querySelector('.truncate')).not.toHaveAttribute('title');
    expect(tipOf(rows[0]!.querySelector('.truncate')!)).toBe('site · Chat a · ls -la');
    expect(within(box).getByTestId('allow-all-safe-go')).toHaveTextContent(ALLOW_ALL_SAFE.copy.confirmGo(3));
    // Never mentioned: the Medium, High and unrated commands.
    expect(box).not.toHaveTextContent('left-pad');
    expect(box).not.toHaveTextContent('rm -rf');
    expect(box).not.toHaveTextContent('unrated');
  });

  it('every item is ticked by default; unticking one lowers the count on the button', () => {
    renderWithIdx(<AllowAllSafeButton />, { state: board() });
    open();
    const ticks = screen.getAllByTestId('allow-all-safe-tick') as HTMLInputElement[];
    expect(ticks.every((t) => t.checked)).toBe(true);
    fireEvent.click(ticks[1]!);
    expect(screen.getByTestId('allow-all-safe-go')).toHaveTextContent(ALLOW_ALL_SAFE.copy.confirmGo(2));
  });

  it('opening the confirmation again does not stack a store listener, and Not now removes it', () => {
    const { store } = renderWithIdx(<AllowAllSafeButton />, { state: board() });
    const orig = store.subscribe.bind(store);
    let live = 0;
    store.subscribe = ((listener: Parameters<typeof store.subscribe>[0]) => {
      live += 1;
      const unsub = orig(listener);
      return () => { live -= 1; unsub(); };
    }) as typeof store.subscribe;
    open();
    const opened = live;
    expect(opened).toBeGreaterThan(0);
    open();
    expect(live).toBe(opened);
    fireEvent.click(screen.getByTestId('allow-all-safe-cancel'));
    expect(live).toBe(opened - 1);
  });

  it('Not now sends nothing and closes it', async () => {
    const { client } = renderWithIdx(<AllowAllSafeButton />, { state: board() });
    open();
    fireEvent.click(screen.getByTestId('allow-all-safe-cancel'));
    await advance(ALLOW_ALL_SAFE.undoMs * 3);
    expect(answers(client)).toEqual([]);
    expect(screen.queryByTestId('allow-all-safe-confirm')).toBeNull();
  });

  it('Allow N with every item unticked cannot be pressed', () => {
    renderWithIdx(<AllowAllSafeButton />, { state: board() });
    open();
    for (const t of screen.getAllByTestId('allow-all-safe-tick')) fireEvent.click(t);
    expect(screen.getByTestId('allow-all-safe-go')).toBeDisabled();
  });

  it('a request that arrives after the confirmation opened is not included and not sent', async () => {
    const { client, store } = renderWithIdx(<AllowAllSafeButton />, { state: board() });
    open();
    act(() => {
      store.setState((s) => ({
        sessions: { ...s.sessions, g: makeSession({ id: 'g', title: 'Chat g' }) },
        permissions: { ...s.permissions, g: [makePermission({ id: 'perm-g', sessionId: 'g', ts: 70, risk: safe, input: { command: 'ls late' } })] },
      }));
    });
    // Not listed in the open confirmation.
    expect(within(screen.getByTestId('allow-all-safe-confirm')).getAllByTestId('allow-all-safe-item')).toHaveLength(3);
    go();
    await advance(ALLOW_ALL_SAFE.undoMs + 100);
    expect(answers(client).map((a) => a.permissionId).sort()).toEqual(['perm-a', 'perm-b', 'perm-c']);
  });
});

describe('IDX-1163 Allow all safe: undo and sending', () => {
  it('Allow N shows one undo line; nothing is sent while it counts down', async () => {
    const { client } = renderWithIdx(<AllowAllSafeButton />, { state: board() });
    open(); go();
    expect(screen.getByTestId('allow-all-safe-undo')).toHaveTextContent(ALLOW_ALL_SAFE.copy.allowing(3, 5));
    await advance(ALLOW_ALL_SAFE.undoMs - 500);
    expect(answers(client)).toEqual([]);
  });

  it('Undo sends nothing, ever, for every request it was going to allow', async () => {
    const { client } = renderWithIdx(<AllowAllSafeButton />, { state: board() });
    open(); go();
    fireEvent.click(screen.getByTestId('allow-all-safe-undo-btn'));
    expect(screen.getByTestId('allow-all-safe-result')).toHaveTextContent(ALLOW_ALL_SAFE.copy.undone);
    await advance(ALLOW_ALL_SAFE.copy.resultMs + 50);
    expect(screen.queryByTestId('allow-all-safe-result')).toBeNull();
    await advance(ALLOW_ALL_SAFE.undoMs * 4);
    expect(answers(client)).toEqual([]);
    // The three are still waiting and still offered.
    // The label shows the count as a quiet number beside the words; the spoken name says it in full.
    expect(screen.getByTestId('allow-all-safe')).toHaveAttribute('aria-label', ALLOW_ALL_SAFE.copy.button(3));
    expect(screen.getByTestId('allow-all-safe-count')).toHaveTextContent('3');
  });

  it('without Undo, after the wait, one allow per request, each with its own chat and its own id', async () => {
    const { client } = renderWithIdx(<AllowAllSafeButton />, { state: board() });
    open(); go();
    await advance(ALLOW_ALL_SAFE.undoMs + 100);
    const sent = answers(client);
    expect(sent).toHaveLength(3);
    expect(sent.map((a) => `${a.sessionId}:${a.permissionId}:${a.decision}`).sort()).toEqual(['a:perm-a:allow', 'b:perm-b:allow', 'c:perm-c:allow']);
  });

  it('Medium, High and unrated requests are never sent', async () => {
    const { client } = renderWithIdx(<AllowAllSafeButton />, { state: board() });
    open(); go();
    await advance(ALLOW_ALL_SAFE.undoMs + 100);
    const sentIds = answers(client).map((a) => a.permissionId);
    for (const bad of ['perm-d', 'perm-e', 'perm-f']) expect(sentIds).not.toContain(bad);
  });

  it('Send now sends at once and only once', async () => {
    const { client } = renderWithIdx(<AllowAllSafeButton />, { state: board() });
    open(); go();
    fireEvent.click(screen.getByTestId('allow-all-safe-send-now'));
    await settle();
    expect(answers(client)).toHaveLength(3);
    await advance(ALLOW_ALL_SAFE.undoMs * 3);
    expect(answers(client)).toHaveLength(3);
  });

  it('IDX-1183: leaving the page during the countdown still sends each pressed request once', async () => {
    const { client, unmount } = renderWithIdx(<AllowAllSafeButton />, { state: board() });
    open(); go();
    unmount();
    await advance(ALLOW_ALL_SAFE.undoMs + 100);
    expect(answers(client).map((a) => a.permissionId).sort()).toEqual(['perm-a', 'perm-b', 'perm-c']);
    await advance(ALLOW_ALL_SAFE.undoMs * 3);
    expect(answers(client)).toHaveLength(3);
  });

  it('IDX-1183: the window losing focus during the countdown still sends', async () => {
    const { client } = renderWithIdx(<AllowAllSafeButton />, { state: board() });
    open(); go();
    act(() => { window.dispatchEvent(new Event('blur')); });
    await advance(ALLOW_ALL_SAFE.undoMs + 100);
    expect(answers(client)).toHaveLength(3);
  });

  it('a ticked-off item is not sent', async () => {
    const { client } = renderWithIdx(<AllowAllSafeButton />, { state: board() });
    open();
    fireEvent.click(screen.getAllByTestId('allow-all-safe-tick')[0]!);
    go();
    await advance(ALLOW_ALL_SAFE.undoMs + 100);
    expect(answers(client).map((a) => a.permissionId).sort()).toEqual(['perm-b', 'perm-c']);
  });

  it('a request that was answered elsewhere during the countdown is not sent again', async () => {
    const { client, store } = renderWithIdx(<AllowAllSafeButton />, { state: board() });
    open(); go();
    act(() => { store.setState((s) => ({ permissions: { ...s.permissions, a: [] } })); });
    await advance(ALLOW_ALL_SAFE.undoMs + 100);
    expect(answers(client).map((a) => a.permissionId).sort()).toEqual(['perm-b', 'perm-c']);
  });

  it('a request that stopped being Low risk during the countdown is not sent', async () => {
    const { client, store } = renderWithIdx(<AllowAllSafeButton />, { state: board() });
    open(); go();
    act(() => { store.setState((s) => ({ permissions: { ...s.permissions, b: [{ ...s.permissions['b']![0]!, risk: caution }] } })); });
    await advance(ALLOW_ALL_SAFE.undoMs + 100);
    expect(answers(client).map((a) => a.permissionId).sort()).toEqual(['perm-a', 'perm-c']);
  });

  it('a chat that gets a newer High request during the countdown is left waiting entirely (its old Low one is not sent)', async () => {
    const { client, store } = renderWithIdx(<AllowAllSafeButton />, { state: board() });
    open(); go();
    act(() => { store.setState((s) => ({ permissions: { ...s.permissions, c: [...s.permissions['c']!, makePermission({ id: 'perm-c2', sessionId: 'c', ts: 99, risk: serious, input: { command: 'rm -rf /' } })] } })); });
    await advance(ALLOW_ALL_SAFE.undoMs + 100);
    expect(answers(client).map((a) => a.permissionId).sort()).toEqual(['perm-a', 'perm-b']);
  });

  it('while a batch is counting down, its requests are not offered again', () => {
    renderWithIdx(<AllowAllSafeButton />, { state: board() });
    open(); go();
    expect(screen.queryByTestId('allow-all-safe')).toBeNull();
  });
});

describe('IDX-1163 Allow all safe: one failure does not stop the rest', () => {
  it('the failing one stays waiting with a reason; the others go through', async () => {
    const host = createFakeHost({
      'session.answerPermission': (p: { permissionId: string }) => { if (p.permissionId === 'perm-b') throw new Error('chat is busy'); return { ok: true } as never; },
    } as never);
    const Probe = () => <span data-testid="probe-b">{useAllowFailure('perm-b') ?? ''}</span>;
    const { client, store } = renderWithIdx(<><AllowAllSafeButton /><Probe /></>, { client: host, state: board() });
    open(); go();
    await advance(ALLOW_ALL_SAFE.undoMs + 100);
    expect(answers(client).map((a) => a.permissionId).sort()).toEqual(['perm-a', 'perm-b', 'perm-c']);
    expect(screen.getByTestId('probe-b')).toHaveTextContent(ALLOW_ALL_SAFE.copy.failed('chat is busy'));
    expect(screen.getByTestId('allow-all-safe-result')).toHaveTextContent(ALLOW_ALL_SAFE.copy.failedSummary(1));
    // The store still holds the failed one as waiting (the host never resolved it).
    expect(store.getState().permissions['b']).toHaveLength(1);
  });
});

describe('IDX-1163 Allow all safe: the palette entry point', () => {
  it('open() from outside opens the same confirmation, and does nothing when nothing is safe', () => {
    let api: ReturnType<typeof useAllowAllSafe> | undefined;
    const Probe = () => { api = useAllowAllSafe(); return null; };
    renderWithIdx(<><Probe /><AllowAllSafeButton /></>, { state: board() });
    expect(api!.count).toBe(3);
    act(() => api!.open());
    expect(screen.getByTestId('allow-all-safe-confirm')).toBeInTheDocument();
  });

  it('open() with nothing safe opens nothing', () => {
    let api: ReturnType<typeof useAllowAllSafe> | undefined;
    const Probe = () => { api = useAllowAllSafe(); return null; };
    renderWithIdx(<><Probe /><AllowAllSafeButton /></>, { state: { sessions: {}, permissions: {} } });
    act(() => api!.open());
    expect(screen.queryByTestId('allow-all-safe-confirm')).toBeNull();
  });
});

describe('ticket 1183 round 2: the confirmation does not stay open', () => {
  it('R2-28: it says "low-risk" in lower case and carries a border and the menu shadow', () => {
    renderWithIdx(<AllowAllSafeButton />, { state: board() });
    open();
    const card = screen.getByTestId('allow-all-safe-confirm');
    expect(card).toHaveAttribute('aria-label', 'Allow 3 low-risk requests?');
    expect(card.className).toMatch(/shadow-menu/);
    expect(card.className).toMatch(/border/);
  });
  it('R2-29: Escape anywhere, a press outside and a change of page each close it, and send nothing', () => {
    const { client, store } = renderWithIdx(<AllowAllSafeButton />, { state: { ...board(), view: 'home' } });
    open();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('allow-all-safe-confirm')).toBeNull();
    open();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId('allow-all-safe-confirm')).toBeNull();
    open();
    act(() => { store.setState({ view: 'chat' }); });
    expect(screen.queryByTestId('allow-all-safe-confirm')).toBeNull();
    expect(answers(client)).toHaveLength(0);
  });
});
