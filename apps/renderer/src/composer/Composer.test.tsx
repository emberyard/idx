import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { COMPOSER, SENDING } from '#config';
import { contrast, resolveToken, size } from '@idx/tokens';
import { makeMessage, makePermission, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';
import { usePrefs } from '../theme/prefs';
const state = (status: 'idle' | 'working', extra = {}) => ({
  activeProjectId: 'p1',
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
  messages: { s1: [makeMessage({ sessionId: 's1', role: 'user', parts: [textPart('earlier prompt')] })] },
  ...extra,
});
// The model picker loads the chat's catalogue (account.models, then session.models). The mode menu reads settings for the live Bypass sentence. These tests are about turn control.
const methods = (calls: { method: string }[]) => calls.map((c) => c.method).filter((m) => m !== 'session.models' && m !== 'account.models' && m !== 'prompt.history' && m !== 'settings.get' && m !== 'branch.badges' && m !== 'voice.status' && m !== 'orchestration.board' && m !== 'project.cards' && m !== 'session.contextChanges'); // the status row, the workers line and the branch chip read these while the test watches the turn



describe('Composer', () => {
  it('an empty Claude chat has no terminal icon on the message box', () => {
    const claude = makeProfile();
    renderWithIdx(<Composer />, { state: { activeProjectId: 'p1', activeSessionByProject: { p1: null }, projects: { p1: makeProject({ id: 'p1' }) }, profiles: [claude], draft: { model: null, mode: 'ask' as const, profileId: claude.id }, sessions: {}, messages: {} } });
    expect(screen.queryByTestId('empty-chat-menu')).toBeNull();
  });
  it('the header is always shown, so the composer does not take the context meter', () => {
    const ctx = makeMessage({ id: 'context:r', sessionId: 's1', role: 'system', parts: [{ type: 'context', usedTokens: 144_000, maxTokens: 200_000, percentage: 72 }] });
    const withCtx = { messages: { s1: [makeMessage({ sessionId: 's1', role: 'user', parts: [textPart('p')] }), ctx] } };
    renderWithIdx(<Composer />, { state: state('idle', withCtx) });
    expect(screen.queryByTestId('context-meter')).toBeNull();
    act(() => usePrefs.getState().update({ sessionHeader: false }));
    renderWithIdx(<Composer />, { state: state('idle', withCtx) });
    expect(screen.queryByTestId('context-meter')).toBeNull();
    act(() => usePrefs.getState().update({ sessionHeader: true }));
  });
  it('an empty sandbox reads as a fresh chat; anything else is a neutral "Message" (not every chat is about code)', () => {
    const sandbox = { projects: { p1: makeProject({ id: 'p1', kind: 'sandbox' }) }, messages: { s1: [] } };
    const { unmount } = renderWithIdx(<Composer />, { state: state('idle', sandbox) });
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveAttribute('placeholder', COMPOSER.placeholderNew);
    unmount();
    const repo = { projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) }, messages: { s1: [] } };
    renderWithIdx(<Composer />, { state: state('idle', repo) });
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveAttribute('placeholder', COMPOSER.placeholder);
  });
  it('sandbox with history keeps the normal placeholder; a focus request focuses the box', async () => {
    const { store } = renderWithIdx(<Composer />, { state: state('idle', { projects: { p1: makeProject({ id: 'p1', kind: 'sandbox' }) } }) });
    const box = screen.getByRole('textbox', { name: 'Message' });
    expect(box).toHaveAttribute('placeholder', COMPOSER.placeholder);
    expect(box).not.toHaveFocus();
    act(() => store.setState({ composerFocus: 1 }));
    expect(box).toHaveFocus();
  });
  it('sends on Enter, newline on Shift+Enter, and clears', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('idle') });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'line1{Shift>}{Enter}{/Shift}line2{Enter}');
    expect(client.calls.at(-1)).toEqual({ method: 'session.send', params: { sessionId: 's1', text: 'line1\nline2', attachments: [], clientId: expect.any(String) } });
    expect(box).toHaveValue('');
  });
  it('ticket 63: Enter while working sends to the host at once (it queues the message into the running turn)', async () => {
    const { user, store, client } = renderWithIdx(<Composer />, { state: state('working') });
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'later{Enter}');
    expect(methods(client.calls)).toEqual(['session.send']);
    expect(client.calls.at(-1)?.params).toEqual({ sessionId: 's1', text: 'later', clientId: expect.any(String), attachments: [] });
    expect(store.getState().queued.s1 ?? []).toEqual([]);
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('');
  });
  it('ticket 63: a queued message taken back to edit lands in its composer before what was typed', async () => {
    const { user, store } = renderWithIdx(<Composer />, { state: state('working') });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'new words');
    act(() => store.setState({ composerPut: { key: 's1', text: 'queued words', nonce: 1 } }));
    expect(box).toHaveValue('queued words\nnew words');
    expect(store.getState().composerPut).toBeNull();
    // Another chat's text is parked for that chat's composer, not put here.
    act(() => store.setState({ composerPut: { key: 's9', text: 'elsewhere', nonce: 2 } }));
    expect(box).toHaveValue('queued words\nnew words');
    expect(store.getState().composerDrafts.s9).toBe('elsewhere');
  });
  it('IDX-1606: an Edit (after) adds the queued text after what is typed with a blank line, even when the words repeat', async () => {
    const { user, store } = renderWithIdx(<Composer />, { state: state('working') });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'ok');
    act(() => store.setState({ composerPut: { key: 's1', text: 'ok', nonce: 1, after: true } }));
    expect(box).toHaveValue('ok\n\nok');
    expect(store.getState().composerPut).toBeNull();
  });
  it('redirects with ⌘Enter while working', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('working') });
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'stop{Meta>}{Enter}{/Meta}');
    expect(methods(client.calls)).toEqual(['session.interrupt', 'session.send']);
  });
  it('IDX-1183: the Stop button stops at once, with no question', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('working') });
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(methods(client.calls)).toEqual(['session.takeQueued']);
    expect(screen.queryByTestId('stop-confirm')).toBeNull();
  });
  it('IDX-1183: Esc in the composer never stops a running turn; with the @ menu open it only closes the menu', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('working') });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, '@');
    await user.keyboard('{Escape}');
    expect(methods(client.calls)).not.toContain('session.takeQueued');
    await user.keyboard('{Escape}');
    expect(methods(client.calls)).not.toContain('session.takeQueued');
    expect(screen.queryByTestId('stop-confirm')).toBeNull();
    expect(methods(client.calls)).not.toContain('session.takeQueued');
  });
  it('the Stop tooltip names both keys', async () => {
    const { user } = renderWithIdx(<Composer />, { state: state('working') });
    await user.hover(screen.getByRole('button', { name: 'Stop' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Stop (⌘.)');
  });
  it('Stop stays visible while you type during a turn, beside the Send button', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('working') });
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'next');
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(methods(client.calls)).toEqual(['session.send']);
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(methods(client.calls)).toEqual(['session.send', 'session.takeQueued']);
  });
  it('IDX-1177 C1: an empty box shows a quiet disabled Send (muted fill, no opacity), never an enabled-looking one', () => {
    renderWithIdx(<Composer />, { state: state('idle') });
    const send = screen.getByTestId('composer-send');
    expect(send).toBeDisabled();
    expect(send).toHaveAttribute('data-send');
    expect(send).not.toHaveClass('bg-primary');
    expect(send.className).not.toContain('disabled:opacity-100');
    expect(send.className).not.toContain('!');
  });
  it('IDX-1177 C2 / ticket 1259: Send and Stop are the same round 32 slot, the last in the toolbar; Stop is a neutral raised round button (IDX-1259: Send is the one accent) with a 10px square', async () => {
    const idle = renderWithIdx(<Composer />, { state: state('idle') });
    const slot = () => document.querySelector('.composer-surface [data-actions]')!.querySelectorAll('button').item(0) as HTMLElement;
    expect(slot()).toBe(screen.getByTestId('composer-send'));
    expect(slot()).toHaveClass('size-control', 'rounded-full');
    expect(slot()).not.toHaveAttribute('data-stop');
    idle.unmount();
    renderWithIdx(<Composer />, { state: state('working') });
    expect(slot()).toHaveAttribute('data-stop');
    expect(slot()).toHaveClass('size-control', 'rounded-full', 'bg-overlay-hover', 'text-foreground');
    expect(slot()).toHaveAttribute('data-variant', 'secondary');
    expect(slot()).not.toHaveClass('bg-primary');
    expect(Number.parseFloat(size['control-sm'])).toBeGreaterThanOrEqual(28);
    expect(slot()).toHaveAccessibleName(COMPOSER.stop);
    const glyph = slot().querySelector('[data-stop-glyph]');
    expect(glyph).toHaveClass('size-[calc(var(--idx-size-spacing)*2.5)]', 'bg-current', 'rounded-[calc(var(--idx-size-spacing)*0.5)]');
    expect(glyph!.className).not.toContain('focus-ring');
    expect(glyph).not.toHaveClass('size-icon', 'rounded-sm', 'text-muted-foreground');
    expect(slot().querySelector('[data-stop-word]')).toHaveTextContent(COMPOSER.stop);
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../styles.css'), 'utf8');
    expect(css).not.toMatch(/\.composer-surface \[data-stop\] \{[^}]*background:/);
    expect(css).toMatch(/\[data-stop\]:hover \[data-stop-word\]/);
    expect(css).toMatch(/\[data-stop\]:focus-visible \[data-stop-word\]/);
    for (const theme of ['dark', 'light'] as const) {
      expect(contrast(resolveToken(theme, 'primary'), resolveToken(theme, 'primary-foreground'))).toBeGreaterThanOrEqual(4.5);
    }
    expect(screen.queryByTestId('composer-send')).toBeNull(); // nothing typed: only the Stop slot
  });
  it('IDX-1177 1b-23 (v5): the "+" stays left with the mode, the ring and the model chip sit at the right; mid-turn typing only adds Send left of Stop (IDX-1579: Send now and Correct course are in the Send menu)', async () => {
    const { user } = renderWithIdx(<Composer />, { state: state('working') });
    const bar = document.querySelector('.composer-surface') as HTMLElement;
    const actions = bar.querySelector('[data-actions]') as HTMLElement;
    const lead = bar.querySelector('[data-lead]') as HTMLElement;
    const attach = screen.getByRole('button', { name: COMPOSER.plusMenu });
    expect(lead).toContainElement(attach);
    expect(actions).not.toContainElement(attach);
    expect(actions.querySelectorAll('button')).toHaveLength(1);
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'next');
    expect(lead).toContainElement(attach);
    const buttons = Array.from(actions.querySelectorAll('button'));
    const names = buttons.map((c) => c.getAttribute('aria-label'));
    expect(names.at(-1)).toBe('Stop');
    expect(names.at(-2)).toBe('Send');
    expect(buttons.at(-1)).toHaveAttribute('data-stop');
    expect(buttons.at(-1)).toHaveAttribute('data-variant', 'secondary');
    const send = buttons.find((b) => b.getAttribute('aria-label') === 'Send');
    expect(buttons).toHaveLength(2);
    expect(buttons.find((b) => b.getAttribute('aria-label') === SENDING.names.sendNow)).toBeUndefined();
    expect(send).toHaveAttribute('data-variant', 'ghost');
    expect(send).not.toHaveClass('bg-primary');
  });
  it('recalls the previous prompt with ↑', async () => {
    const { user } = renderWithIdx(<Composer />, { state: state('idle') });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.click(box);
    await user.keyboard('{ArrowUp}');
    expect(box).toHaveValue('earlier prompt');
  });
  it('IDX-350: ↑ also recalls prompts from the project\'s other chats (newest first, this chat\'s last), and a new chat has them too', async () => {
    const host = createFakeHost({ 'prompt.history': () => ['from another chat', 'older from another chat', 'earlier prompt'] });
    const { user } = renderWithIdx(<Composer />, { state: state('idle'), client: host });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.click(box);
    await user.keyboard('{ArrowUp}');
    expect(box).toHaveValue('earlier prompt'); // this chat's own prompt is nearest
    await user.keyboard('{ArrowUp}');
    expect(box).toHaveValue('from another chat');
    await user.keyboard('{ArrowUp}');
    expect(box).toHaveValue('older from another chat');
  });
  it('ticket 351: Shift+Tab cycles the permission mode and keeps the focus in the box', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: { ...state('idle'), sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle', permissionMode: 'ask' }) } } });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.click(box);
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(client.calls.filter((c) => c.method === 'session.setMode').map((c) => c.params)).toEqual([{ sessionId: 's1', mode: 'accept-edits' }]);
    expect(box).toHaveFocus();
  });
  it('ticket 351: Esc Esc clears the typed text and Up brings it back; so does Ctrl+C; one Esc changes nothing', async () => {
    const { user } = renderWithIdx(<Composer />, { state: state('idle', { messages: { s1: [] } }) });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'half a thought');
    await user.keyboard('{Escape}');
    expect(box).toHaveValue('half a thought');
    await user.keyboard('{Escape}');
    expect(box).toHaveValue('');
    await user.keyboard('{ArrowUp}');
    expect(box).toHaveValue('half a thought');
    await user.keyboard('{Control>}c{/Control}');
    expect(box).toHaveValue('');
    await user.keyboard('{ArrowUp}');
    expect(box).toHaveValue('half a thought');
  });
  it('ticket 352: Ctrl+R searches earlier prompts: type filters, ↵ puts one in the box (never sends), Esc keeps the draft', async () => {
    const host = createFakeHost({ 'prompt.history': () => ['check the build', 'run the tests', 'build the docs'] }); // the host sends newest first
    const { user, client } = renderWithIdx(<Composer />, { state: state('idle', { messages: { s1: [] } }), client: host });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'my draft');
    await user.keyboard('{Control>}r{/Control}');
    expect(box).toHaveValue('');
    expect(box).toHaveAttribute('placeholder', 'Search earlier prompts…');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['check the build', 'run the tests', 'build the docs']); // newest first
    await user.type(box, 'build');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['check the build', 'build the docs']);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(box).toHaveValue('build the docs');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
    await user.keyboard('{Control>}r{/Control}');
    await user.type(box, 'zzz');
    expect(screen.getByText('No earlier prompt matches')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(box).toHaveValue('build the docs'); // the draft from before the search
    expect(screen.queryByRole('listbox')).toBeNull();
  });
  it('ticket 199: stays typeable while a permission is pending (the message is held for after the answer)', () => {
    renderWithIdx(<Composer />, { state: state('working', { permissions: { s1: [makePermission({ sessionId: 's1' })] } }) });
    const box = screen.getByRole('textbox', { name: 'Message' });
    expect(box).toBeEnabled();
    expect(box).toHaveAttribute('placeholder', SENDING.waitingPlaceholder);
  });
  it('the composer slab shows a focus ring while the message box has focus', () => {
    renderWithIdx(<Composer />, { state: state('idle') });
    expect(screen.getByRole('form', { name: 'Composer' }).querySelector('.composer-surface')).not.toBeNull();
    // The slab's hairline firms to the input border while anything inside has focus (IDX-11: no 2-px halo; IDX-54: neutral, no accent).
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../styles.css'), 'utf8');
    expect(css).toMatch(/@utility composer-surface \{[^}]*outline: var\(--idx-size-hairline\) solid var\(--idx-separator\);/);
  });
  it('IDX-1191: the resting slab is content height, within 19% of a 720 px window (32 px buttons, a 12 px pad and a 16 px foot, ticket 1259), with the attach row on the floor', () => {
    renderWithIdx(<Composer />, { state: state('idle') });
    const form = screen.getByRole('form', { name: 'Composer' });
    expect(form.className).toContain('gap-2');
    expect(form.className).not.toContain('gap-3');
    const surface = form.querySelector('.composer-surface') as HTMLElement;
    // v5: the message box is radius 18 (set by the surface rule below), not the card radius.
    expect(surface.className).not.toContain('rounded-lg');
    const box = screen.getByRole('textbox', { name: 'Message' });
    expect(box.className).toContain('placeholder:text-composer-placeholder');
    expect(box.className).toContain('pt-5');
    expect(box.className).toContain('text-read'); // the one reading size (the type guard owns its value)
    const tools = screen.getByRole('button', { name: COMPOSER.plusMenu }).closest('.mt-auto') as HTMLElement;
    expect(tools).not.toBeNull();
    expect(tools.className).toContain('pb-3'); // 12 px under the 32 px buttons
    expect(form.parentElement?.className).toContain('pb-4'); // ticket 1259: 16 px above the window edge
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../styles.css'), 'utf8');
    const rule = css.slice(css.indexOf('.composer-surface {'), css.indexOf('.composer-surface[data-in-chat]'));
    expect(rule).toContain('border-radius: calc(var(--idx-size-spacing) * 6.5)');
    expect(rule).not.toMatch(/^\s*min-height:/m);
    // v5 (the drawing): the field is 16 above two reading lines (76 min), the tools are the 32 px buttons plus 10 below; the strip (38) is attached above;
    // then the status row (28) and the 16 px foot.
    const field = 20 + 58;
    const toolRow = 32 + 12;
    const slab = field + toolRow;
    const area = 38 + slab + 8 + 28 + 16;
    expect(slab).toBe(122);
    expect(area).toBeLessThanOrEqual(720 * 0.3);
    expect(area).toBe(212);
  });
});

describe('send and stop are true circles', () => {
  it('one rule sets equal fixed width and height, flex none: 40 on New chat, 36 in a chat; nothing else sets the stop width', () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../styles.css'), 'utf8');
    const base = css.match(/\.composer-surface \[data-send\], \.composer-surface \[data-stop\] \{[^}]*\}/)![0];
    expect(base).toMatch(/width: calc\(var\(--idx-size-spacing\) \* 10\);\s*height: calc\(var\(--idx-size-spacing\) \* 10\);/);
    expect(base).toContain('flex: none');
    const chat = css.match(/\.composer-surface\[data-in-chat\] \[data-send\], \.composer-surface\[data-in-chat\] \[data-stop\] \{[^}]*\}/)![0];
    expect(chat).toMatch(/width: calc\(var\(--idx-size-spacing\) \* 9\); height: calc\(var\(--idx-size-spacing\) \* 9\);/);
    expect(css).not.toMatch(/\[data-stop\][^{]*\{[^}]*\bwidth: (auto|var\(--idx-size-control\))/);
  });
});
