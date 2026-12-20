import { act, screen, within } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REWIND } from '#config';
import { Composer } from '../composer/Composer';
import { Transcript } from '../chat/Transcript';
import type { RewindPlan } from '../host/rpc';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useOverlayStore } from '../ui';
import { RewindPanel } from './RewindPanel';
import { useRewind } from './rewindStore';

const C = REWIND.copy;
const ok = (over: Partial<RewindPlan> = {}): RewindPlan => ({
  messageId: 'u2', prompt: 'refactor the parser', promptAt: 1_700_000_000_000, provider: 'claude', retentionDays: 30, terminalFallback: false,
  code: { available: true, filesChanged: ['/p/src/a.ts', '/p/src/b.ts'], insertions: 4, deletions: 9 },
  conversation: { available: true },
  ...over,
});
const none = { filesChanged: [] as string[], insertions: 0, deletions: 0 };
const msgs = [
  makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('first prompt')] }),
  makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', ts: 2, parts: [textPart('done')] }),
  makeMessage({ id: 'u2', sessionId: 's1', role: 'user', ts: 3, parts: [textPart('refactor the parser')] }),
];
const state = (kind: 'claude' | 'gemini' = 'claude', status: 'idle' | 'working' = 'idle') => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind, status, providerSessionId: 'prov' }) }, messages: { s1: msgs },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
});
function Harness() {
  const ref = useRef<HTMLDivElement>(null);
  return <div ref={ref} className="relative"><RewindPanel sessionId="s1" boundary={ref} /><Composer /></div>;
}
const box = () => screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
const radio = (mode: string) => screen.getByRole('radio', { name: new RegExp(`^${mode}`) });
const open = (id: string | null = 'u2') => act(() => useRewind.getState().open('s1', id));
const handlers = (c: { handlers: unknown }) => c.handlers as Record<string, (p: unknown) => unknown>;
afterEach(() => { act(() => { useRewind.getState().close(); }); });

describe('IDX-227 Rewind panel', () => {
  it('shows the dry run, the not-tracked warning and the retention note; the safe choice is the default and Enter confirms it', async () => {
    const { user, client } = renderWithIdx(<Harness />, { state: state() });
    handlers(client)['session.rewindPlan'] = () => ok();
    handlers(client)['session.rewind'] = () => ({ mode: 'conversation', session: makeSession({ id: 's2', projectId: 'p1' }), previousSessionId: 's1', prompt: 'refactor the parser', filesRestored: 0 });
    open();
    expect(await screen.findByTestId('rewind-prompt')).toHaveTextContent('refactor the parser');
    const preview = screen.getByTestId('rewind-preview');
    expect(preview).toHaveTextContent('/p/src/a.ts');
    expect(preview).toHaveTextContent('+4 −9');
    expect(screen.getByTestId('rewind-panel')).toHaveTextContent(C.notTracked);
    expect(screen.getByTestId('rewind-panel')).toHaveTextContent('about 30 days');
    expect(radio(C.conversation)).toHaveAttribute('aria-checked', 'true');
    expect(radio(C.conversation)).toHaveFocus();
    expect(radio(C.both)).toHaveAttribute('aria-checked', 'false');
    await user.keyboard('{Enter}');
    expect(client.calls).toContainEqual({ method: 'session.rewind', params: { sessionId: 's1', messageId: 'u2', mode: 'conversation' } });
    expect(screen.queryByTestId('rewind-panel')).toBeNull();
    // the prompt goes back into the new chat's message box, and focus is the composer's
    expect(box()).toHaveValue('refactor the parser');
    expect(box()).toHaveFocus();
  });

  it('IDX-1183 UX-32: no checkpoint: only what works is offered (no disabled choices) and the reason is said once', async () => {
    const { client } = renderWithIdx(<Harness />, { state: state() });
    handlers(client)['session.rewindPlan'] = () => ok({ code: { available: false, reason: C.noCheckpoint, ...none } });
    open();
    await screen.findByTestId('rewind-no-code');
    expect(screen.queryByRole('radio', { name: new RegExp(`^${C.code}`) })).toBeNull();
    expect(screen.queryByRole('radio', { name: new RegExp(`^${C.both}`) })).toBeNull();
    expect(radio(C.conversation)).toBeEnabled();
    expect(screen.getAllByText(C.noCheckpoint)).toHaveLength(1);
    expect(screen.queryByTestId('rewind-preview')).toBeNull();
  });

  it('only the file restore is possible: nothing is preselected and Enter does nothing until a choice is made', async () => {
    const { user, client } = renderWithIdx(<Harness />, { state: state() });
    handlers(client)['session.rewindPlan'] = () => ok({ conversation: { available: false, reason: C.noConversation } });
    open();
    await screen.findByTestId('rewind-preview');
    expect(screen.getByTestId('rewind-confirm')).toBeDisabled();
    expect(screen.getAllByRole('radio').filter((r) => r.getAttribute('aria-checked') === 'true')).toHaveLength(0);
    await user.click(radio(C.code));
    expect(screen.getByTestId('rewind-confirm')).toBeEnabled();
  });

  it('arrow keys move among the available choices; Enter on code only calls code', async () => {
    const { user, client } = renderWithIdx(<Harness />, { state: state() });
    handlers(client)['session.rewindPlan'] = () => ok();
    handlers(client)['session.rewind'] = () => ({ mode: 'code', session: makeSession({ id: 's1', projectId: 'p1' }), previousSessionId: 's1', prompt: '', filesRestored: 2 });
    open();
    await screen.findByTestId('rewind-preview');
    await user.keyboard('{ArrowDown}');
    expect(radio(C.code)).toHaveAttribute('aria-checked', 'true');
    await user.keyboard('{Enter}');
    expect(client.calls).toContainEqual({ method: 'session.rewind', params: { sessionId: 's1', messageId: 'u2', mode: 'code' } });
  });

  it('Esc and Never mind close it without calling anything; focus returns to the message box', async () => {
    const { user, client } = renderWithIdx(<Harness />, { state: state() });
    handlers(client)['session.rewindPlan'] = () => ok();
    open();
    await screen.findByTestId('rewind-preview');
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('rewind-panel')).toBeNull();
    expect(box()).toHaveFocus();
    open();
    await screen.findByTestId('rewind-preview');
    await user.click(screen.getByRole('button', { name: new RegExp(C.cancel) }));
    expect(screen.queryByTestId('rewind-panel')).toBeNull();
    expect(client.calls.some((c) => c.method === 'session.rewind')).toBe(false);
  });

  it('Gemini: says plainly that chat view has no checkpoints, with Continue in terminal', async () => {
    const { client } = renderWithIdx(<Harness />, { state: state('gemini') });
    handlers(client)['session.rewindPlan'] = () => ok({ provider: 'gemini', terminalFallback: true, code: { available: false, reason: C.geminiUnavailable, ...none }, conversation: { available: false, reason: C.geminiUnavailable } });
    open();
    expect(await screen.findByTestId('rewind-fallback')).toHaveTextContent('Gemini checkpoints are not available in chat view; open in terminal and use /restore.');
    expect(screen.getByRole('button', { name: C.continueInTerminal })).toBeEnabled();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('an agent that cannot rewind offers Start a new chat from here: a pack of the turns before, then the prompt, in a new chat on the same account', async () => {
    const { client, user, store } = renderWithIdx(<Harness />, { state: state('gemini') });
    handlers(client)['session.rewindPlan'] = () => ok({ provider: 'gemini', terminalFallback: true, code: { available: false, reason: C.geminiUnavailable, ...none }, conversation: { available: false, reason: C.geminiUnavailable } });
    handlers(client)['context.pack'] = () => ({ text: 'PACK BEFORE' });
    handlers(client)['session.contextReview'] = () => ({ flags: [] }); // ticket 1680: the review lab is finished, so the card asks the host

    open();
    expect(await screen.findByTestId('rewind-restart')).toHaveTextContent(C.restartHereHelp('Gemini'));
    await user.click(screen.getByRole('button', { name: C.restartHere }));
    await vi.waitFor(() => expect(store.getState().forkPending).toMatchObject({ parentId: 's1' }));
    expect(client.calls).toContainEqual({ method: 'context.pack', params: { chatId: 's1', before: 'u2' } });
    // The box takes it (the put is consumed by the message box): nothing is sent.
    // ticket 1857: the pack before is one Pasted text chip; the box holds only the prompt restarted from.
    await vi.waitFor(() => expect(box().value).toBe('refactor the parser'));
    expect(await screen.findByRole('button', { name: /Pasted text, \d+ lines?: show preview/ })).toBeInTheDocument();
    expect(client.calls.some((c) => c.method === 'session.create' || c.method === 'session.send')).toBe(false);
  });

  it('Claude keeps its own rewind (no Start a new chat from here)', async () => {
    const { client } = renderWithIdx(<Harness />, { state: state('claude') });
    handlers(client)['session.rewindPlan'] = () => ok();
    open();
    await screen.findByTestId('rewind-prompt');
    expect(screen.queryByTestId('rewind-restart')).toBeNull();
  });

  it('without a chosen prompt it lists the latest prompts, newest first, and Enter picks one', async () => {
    const { user, client } = renderWithIdx(<Harness />, { state: state() });
    handlers(client)['session.rewindPlan'] = () => ok();
    open(null);
    const list = await screen.findByRole('listbox', { name: 'Your recent prompts' });
    const items = within(list).getAllByRole('option');
    expect(items.map((i) => i.textContent)).toEqual([expect.stringContaining('refactor the parser'), expect.stringContaining('first prompt')]);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(useRewind.getState().messageId).toBe('u1');
    await screen.findByTestId('rewind-prompt');
    expect(client.calls).toContainEqual({ method: 'session.rewindPlan', params: { sessionId: 's1', messageId: 'u1' } });
  });
});

describe('IDX-227 entry points', () => {
  it('Esc twice on an idle chat with an empty box opens it; Esc once does not; a typed draft is never taken over', async () => {
    const { user } = renderWithIdx(<Harness />, { state: state() });
    await user.click(box());
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('rewind-panel')).toBeNull();
    await user.keyboard('{Escape}');
    expect(screen.getByTestId('rewind-panel')).toBeInTheDocument();
    act(() => useRewind.getState().close());
    await user.click(box());
    await user.type(box(), 'draft');
    await user.keyboard('{Escape}{Escape}');
    expect(screen.queryByTestId('rewind-panel')).toBeNull();
  });

  it('R2-08: Esc that closes a layer, and the Esc right after it, never open Rewind; a fresh Esc Esc later still does', async () => {
    const { user } = renderWithIdx(<Harness />, { state: state() });
    const clock = vi.spyOn(Date, 'now');
    await user.click(box());
    clock.mockReturnValue(10_000);
    const layer = useOverlayStore.getState().push(null);
    await user.keyboard('{Escape}'); // closes a menu (a layer was open)
    act(() => useOverlayStore.getState().pop(layer));
    clock.mockReturnValue(10_200);
    await user.keyboard('{Escape}{Escape}');
    expect(screen.queryByTestId('rewind-panel')).toBeNull();
    clock.mockReturnValue(11_000);
    await user.keyboard('{Escape}{Escape}');
    expect(screen.getByTestId('rewind-panel')).toBeInTheDocument();
    clock.mockRestore();
  });

  it('R2-08: opened from the message box it sits above the box (8 px clear of the box slot), not over it', async () => {
    const rect = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 800, width: 800, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('data-testid') === 'composer-slot' ? rect(500, 600) : rect(0, 600);
    });
    function WithSlot() {
      const ref = useRef<HTMLDivElement>(null);
      return <div ref={ref} className="relative"><RewindPanel sessionId="s1" boundary={ref} /><div data-testid="composer-slot"><Composer /></div></div>;
    }
    renderWithIdx(<WithSlot />, { state: state() });
    open(null);
    const panel = await screen.findByTestId('rewind-panel');
    expect(panel).toHaveAttribute('data-anchored', 'composer');
    // IDX-1164 (K6): the panel is a Popover anchored to the box slot, opening upward, so it sits above the slot and the Popover keeps it clear of it (no inline `bottom` any more).
    const pop = panel.closest('[data-kit="popover"]') as HTMLElement;
    expect(pop).not.toBeNull();
    expect(Number.parseFloat(pop.style.top)).toBeLessThanOrEqual(500);
    spy.mockRestore();
  });

  it('on a running turn Esc stops nothing by default and never opens Rewind', async () => {
    const { user } = renderWithIdx(<Harness />, { state: { ...state('claude', 'working'), messages: { s1: [...msgs, makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [{ type: 'tool_use', id: 't', name: 'Bash', input: {} }] })] } } });
    await user.click(box());
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('stop-confirm')).toBeNull();
    await user.keyboard('{Escape}{Escape}');
    expect(screen.queryByTestId('rewind-panel')).toBeNull();
  });

  it('/rewind opens the panel for this chat and is not sent as a prompt', async () => {
    const { user, client } = renderWithIdx(<Harness />, { state: state() });
    await user.click(box());
    await user.type(box(), '/rewind{Enter}');
    // the / menu is open while typing: Enter first picks the entry, a second Enter runs it
    if (!screen.queryByTestId('rewind-panel')) await user.keyboard('{Enter}');
    expect(screen.getByTestId('rewind-panel')).toBeInTheDocument();
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
    expect(box()).toHaveValue('');
  });

  it('every prompt in the transcript has Rewind to here, which opens the panel at that prompt', async () => {
    const { user, client } = renderWithIdx(<><Transcript sessionId="s1" /><Harness /></>, { state: state() });
    handlers(client)['session.rewindPlan'] = () => ok();
    const menus = screen.getAllByRole('button', { name: 'Message actions' });
    expect(menus).toHaveLength(2);
    await user.click(menus[1]!);
    await user.click(screen.getByRole('menuitem', { name: 'Restore to here' }));
    expect(useRewind.getState()).toMatchObject({ sessionId: 's1', messageId: 'u2' });
  });
});
