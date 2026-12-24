import { AGY_CHAT, ATTENTION_STATE, CHAT_ACTIONS, CHAT_TERMINAL, GEMINI_CLI, HEADER_TITLE } from '#config';
import { contrast, effect, lookPalette, paint } from '@idx/tokens';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockMatchMedia } from '../test/media';
import { getPreloadMock as pm } from '../test/preloadMock';
import { makeAttention, makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { openGroup } from '../test/chatMenu';
import { placeMenu } from '../shell/placeMenu';
import { findMenuEntry } from '../ui';
import { useHeaderSlot } from '../shell/headerSlot';
import { headerChatTitle } from '../sidebar/displayedTitle';
import { SessionHeader, titleTailStart } from './SessionHeader';
import { ChatWidthButton } from './ChatWidthMenu';
import { tipOf } from '../test/tooltip';

type Handler = (p: Record<string, unknown>) => unknown;
const s1 = makeSession({ id: 's1', projectId: 'p1', title: 'Add farewell', providerSessionId: 'prov-1', model: 'opus-x', permissionMode: 'plan' });
const state = {
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) },
  sessions: { s1 },
  models: [{ value: 'opus-x', displayName: 'Big Model', description: '' }],
  messages: { s1: [
    makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hi')] }),
    makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('Hello.')] }),
  ] },
};
const setup = () => {
  const r = renderWithIdx(<SessionHeader />, { state });
  const on = (m: string, h: Handler) => { (r.client.handlers as Record<string, Handler>)[m] = h; };
  return { ...r, on };
};
const openMenu = async (user: ReturnType<typeof setup>['user']) => {
  await user.click(screen.getByRole('button', { name: 'More chat actions' }));
  return screen.getByRole('menu', { name: 'Chat' });
};

const TOP = ['Rename chat⌘⇧E', 'Pin chat', 'Mark unread', 'Fork chat', 'Copy', 'Archive', 'Show terminal', 'Pop out to new window⌘⌥N', 'Retry last answer', 'Rewind…Goes back to an earlier point. Restored files are not un-restored', 'This Mac', 'Phone', 'All actions…Search every action for this chat']; // ticket 1600: This chat, View, Work, Panels, All actions…
const COPY = ['Copy', 'Copy last answer⌘⇧C', 'Copy transcript⌘⇧M', 'Copy session as Markdown⌘⌥O', 'Copy chat reference', 'Copy resume command']; // first row is Back
// ticket 1600: the groups below are rows of the palette now.
const MORE = ['More', 'Chat width⌃⌘W', 'Detail level⌘⌥L', 'Continue on phone via terminal', 'Open in terminal', 'Open in']; // first row is Back. Watch alerts and Expect left with Put away. ticket 639: New chats here moved to the project menu, What closing means… to Help

describe('header title is the chat name, and the about-line settings stay in the sidebar', () => {
  it('the header name does not take the about-line options, and the row still shows that name', () => {
    const asked = 'Rename the quiet column and leave the tests that pin the title.';
    const session = makeSession({ ...s1, title: 'One reply', titleFull: asked });
    const messages = [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart(asked)] })];
    expect(headerChatTitle(session, messages)).toBe('One reply');
    renderWithIdx(<SessionHeader />, { state: { ...state, sessions: { s1: session }, messages: { s1: messages } } });
    expect(screen.getByRole('button', { name: 'Rename chat: One reply' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: new RegExp(asked) })).toBeNull();
  });
});

describe('IDX-1215 D14: the terminal control keeps its place', () => {
  it('a chat that needs you still shows the Chat | Terminal switch, dimmed, in the same slot', () => {
    const waiting = makeSession({ ...s1, status: 'needs_you' });
    renderWithIdx(<SessionHeader />, { state: { ...state, sessions: { s1: waiting }, permissions: { s1: [{ id: 'p', sessionId: 's1', tool: 'Bash', input: { command: 'git push' }, suggestions: [], ts: 1 }] } } });
    const group = within(screen.getByRole('banner', { name: 'Chat' })).getByRole('radiogroup', { name: 'Show this chat as' });
    expect(group).not.toHaveClass('invisible');
    const cli = within(group).getByRole('radio', { name: CHAT_TERMINAL.copy.terminalLabel });
    expect(cli).toHaveAttribute('aria-disabled', 'true');
    expect(cli).not.toHaveAttribute('title');
    expect(cli.getAttribute('aria-description')).toMatch(/\S/);
    expect(tipOf(cli)).toBe(cli.getAttribute('aria-description'));
    expect(cli.className).toContain('opacity-(--idx-effect-disabled-opacity)');
  });
  it('the dim is measurable: weaker than the live control and still above the 3:1 icon floor, in both themes and both looks', () => {
    const alpha = Number(effect['disabled-opacity']) * 100;
    for (const palette of [undefined, lookPalette('dark'), lookPalette('light')]) {
      for (const theme of ['light', 'dark'] as const) {
        const bg = paint(theme, ['background'], palette);
        // The live quiet control is muted ink; the held one is the full ink at the disabled opacity.
        const live = contrast(paint(theme, ['background', 'muted-foreground'], palette), bg);
        const dim = contrast(paint(theme, ['background', ['foreground', alpha]], palette), bg);
        expect(dim).toBeLessThan(live - 1);
        expect(dim).toBeGreaterThanOrEqual(3);
      }
    }
  });
  it('ticket 1570: in the top bar the Chat | Terminal switch is always there; a chat that cannot go to the terminal now keeps it dimmed with the reason', () => {
    const slot = document.createElement('div');
    document.body.appendChild(slot);
    useHeaderSlot.getState().setEl(slot);
    try {
      const gem = makeSession({ ...s1, kind: 'gemini', status: 'needs_you', providerSessionId: 'gemini:abc', profileId: 'gemini' });
      renderWithIdx(<SessionHeader />, { state: { ...state, sessions: { s1: gem }, profiles: [makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' })] } });
      const group = within(slot).getByRole('radiogroup', { name: CHAT_TERMINAL.copy.switchLabel });
      // IDX-1570: labelled words, not two icons: "Chat | Terminal".
      expect([...group.querySelectorAll('[role=radio]')].map((r) => r.textContent)).toEqual([CHAT_TERMINAL.copy.chatLabel, CHAT_TERMINAL.copy.terminalLabel]);
      expect(within(group).getByRole('radio', { name: CHAT_TERMINAL.copy.chatLabel })).toHaveAttribute('aria-checked', 'true');
      const term = within(group).getByTestId('chat-cli-toggle');
      expect(term).toHaveAttribute('aria-disabled', 'true');
      expect(slot.querySelector('[data-terminal-hold]')).not.toBeNull();
      expect(within(slot).getByRole('button', { name: 'More chat actions' })).toBeInTheDocument();
    } finally {
      useHeaderSlot.getState().setEl(null);
      slot.remove();
    }
  });
  it('ticket 1570: the terminal icon runs the same action as the menu entry (the handoff heads-up, then the terminal)', async () => {
    const slot = document.createElement('div');
    document.body.appendChild(slot);
    useHeaderSlot.getState().setEl(slot);
    try {
      const { user, store } = renderWithIdx(<SessionHeader />, { state });
      await user.click(within(slot).getByTestId('chat-cli-toggle'));
      await user.click(within(screen.getByRole('dialog', { name: 'Open in terminal?' })).getByRole('button', { name: 'Open in terminal' }));
      expect(store.getState().terminals.p1?.[0]?.launch).toEqual({ type: 'claude-handoff', sessionId: 's1', remoteControl: false });
    } finally {
      useHeaderSlot.getState().setEl(null);
      slot.remove();
    }
  });
  it('ticket 1750: a failed Grok chat with a provider session offers Terminal; a chat waiting on an approval still holds it', () => {
    const grok = { ...s1, kind: 'grok' as const, providerSessionId: 'grok:abc', profileId: 'grok' };
    const profiles = [makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' })];
    const failed = renderWithIdx(<SessionHeader />, { state: { ...state, profiles, sessions: { s1: makeSession({ ...grok, status: 'error' }) }, attention: [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'error', since: 1, summary: 'Stopped' })] } });
    expect(within(screen.getByRole('banner', { name: 'Chat' })).getByTestId('chat-cli-toggle')).not.toHaveAttribute('aria-disabled', 'true');
    failed.unmount();
    renderWithIdx(<SessionHeader />, { state: { ...state, profiles, sessions: { s1: makeSession({ ...grok, status: 'needs_you' }) }, permissions: { s1: [{ id: 'p', sessionId: 's1', tool: 'Bash', input: { command: 'git push' }, suggestions: [], ts: 1 }] } } });
    expect(within(screen.getByRole('banner', { name: 'Chat' })).getByTestId('chat-cli-toggle')).toHaveAttribute('aria-disabled', 'true');
  });
  it('a failed chat keeps the same switch', () => {
    renderWithIdx(<SessionHeader />, { state: { ...state, sessions: { s1: makeSession({ ...s1, status: 'error' }) }, attention: [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'error', since: 1, summary: 'Stopped' })] } });
    const group = within(screen.getByRole('banner', { name: 'Chat' })).getByRole('radiogroup', { name: 'Show this chat as' });
    expect(group).toBeInTheDocument();
    expect(group).not.toHaveClass('invisible');
  });
});

describe('IDX-156: Gemini chat header', () => {
  const gem = makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', title: 'hi', providerSessionId: 'gemini:abc', profileId: 'gemini', model: 'gemini-3.1-pro-preview' });
  const profiles = [makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' })];
  it('shows neither the model nor the account (the composer shows both, once; ticket 230), and (ticket 468) the Chat | Terminal switch for a Gemini chat', () => {
    renderWithIdx(<SessionHeader />, { state: { ...state, sessions: { s1: gem }, profiles } });
    const header = screen.getByRole('banner', { name: 'Chat' });
    expect(within(header).queryByTestId('model-chip')).toBeNull();
    expect(within(header).queryByTestId('account-chip')).toBeNull();
    expect(within(header).getByRole('radiogroup', { name: 'Show this chat as' })).toBeInTheDocument();
  });
  it('IDX-577: the Chat | Terminal switch never wraps onto two lines (it made the header taller than its row, over the transcript, in a narrow window) and keeps its size while the title gives way', () => {
    renderWithIdx(<SessionHeader />, { state: { ...state, sessions: { s1: gem }, profiles } });
    const group = within(screen.getByRole('banner', { name: 'Chat' })).getByRole('radiogroup', { name: 'Show this chat as' });
    expect(group).toHaveClass('flex-nowrap', 'shrink-0');
    expect(group).not.toHaveClass('flex-wrap');
  });
});

describe('ticket 817: a long title never pushes the header onto two lines', () => {
  it('the title and its marks share one line: the title button gives way (ellipsis) instead of wrapping the CLI mark below it', () => {
    const long = makeSession({ ...s1, title: 'AVeryLongUnbrokenTitleWithoutAnySpacesThatKeepsGoingAndGoingAndGoingUntilItOverflowsEverything' });
    renderWithIdx(<SessionHeader />, { state: { ...state, sessions: { s1: long } } });
    const title = screen.getByRole('button', { name: /^Rename chat: AVeryLong/ });
    const group = title.closest('.text-sm')!;
    expect(group).toHaveClass('flex-nowrap');
    expect(group).not.toHaveClass('flex-wrap');
    // IDX-1207: a long title is cut in the middle: the head ellipsizes on one line, the tail stays.
    const middle = title.querySelector('[data-middle-title]')!;
    expect(middle).toHaveClass('whitespace-pre');
    expect(middle.firstElementChild).toHaveClass('text-ellipsis');
    expect(title.closest('[class*="min-w-header-title"]')).not.toBeNull();
  });
  it('v5: the header says the project and the title only; the title sizes to its text and no agent mark follows it', () => {
    renderWithIdx(<SessionHeader />, { state });
    const title = screen.getByRole('button', { name: /^Rename chat:/ });
    const row = title.closest('.text-sm')!;
    expect(row.querySelector('[data-cli-mark]')).toBeNull();
    expect(title).not.toHaveClass('flex-1');
    expect(title.parentElement).not.toHaveClass('flex-1');
  });
  it('IDX-1183 (R2A2): the plan meter is not a header chip (the footer usage bar and Activity carry it); the context window is a ⋯ menu row', () => {
    const done = makeSession({ ...s1, status: 'idle' });
    const withContext = { s1: [...state.messages.s1, makeMessage({ id: 'context:r', sessionId: 's1', role: 'system', parts: [{ type: 'context', usedTokens: 40_000, maxTokens: 200_000, percentage: 20 }] })] };
    renderWithIdx(<SessionHeader />, { state: { ...state, sessions: { s1: done }, messages: withContext } });
    expect(screen.queryByTestId('chat-header-meter')).toBeNull();
  });
});

describe('SessionHeader', () => {
  it('IDX-1335 (finding 7): an Antigravity chat in Run without asking says in one line, first in the menu, that it runs everything; Ask mode and a Claude chat in Bypass do not', async () => {
    const agy = makeProfile({ id: 'antigravity', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-default' });
    const chat = (over: Record<string, unknown>) => makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', profileId: 'antigravity', title: 'Agy', providerSessionId: 'agy:abc', ...over });
    const first = async (sess: ReturnType<typeof makeSession>, profiles: ReturnType<typeof makeProfile>[]) => {
      const r = renderWithIdx(<SessionHeader />, { state: { ...state, profiles, sessions: { s1: sess } } });
      const menu = await openMenu(r.user);
      const labels = within(menu).getAllByRole('menuitem').map((m) => m.textContent ?? '');
      r.unmount();
      return labels;
    };
    expect((await first(chat({ permissionMode: 'bypass' }), [agy]))[0]).toContain(GEMINI_CLI.bypassRunsAll);
    expect((await first(chat({ permissionMode: 'ask' }), [agy])).some((l) => l.includes(GEMINI_CLI.bypassRunsAll))).toBe(false);
    const chatView = makeProfile({ id: 'antigravity', label: 'Pro', provider: 'gemini', kind: 'antigravity-google', env: { [AGY_CHAT.personalChatEnv]: AGY_CHAT.personalChatValue } });
    expect((await first(chat({ permissionMode: 'bypass' }), [chatView]))[0]).toContain(GEMINI_CLI.bypassRunsAll);
    expect((await first(makeSession({ id: 's1', projectId: 'p1', permissionMode: 'bypass', providerSessionId: 'prov-1' }), [])).some((l) => l.includes(GEMINI_CLI.bypassRunsAll))).toBe(false);
  });

  it('Gemini parity: a Gemini session offers Show terminal + `gemini --resume <uuid>`, and Fork opens a new Gemini chat from a summary (the app fork); no "≈ $" when the CLI gave no cost', async () => {
    const g = makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', title: 'Gem', providerSessionId: 'gemini:abc-123' });
    const usage = { type: 'usage' as const, inputTokens: 7000, outputTokens: 300, durationMs: 43000, costUsd: 0, totalCostUsd: 0, totalTokens: 7300 };
    const { user } = renderWithIdx(<SessionHeader />, { state: { ...state, sessions: { s1: g },
      messages: { s1: [makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('Hi.'), usage as never] })] } } });
    // ticket 147: a Gemini sign-in is not metered: no running total chip at all (and never a "$").
    expect(screen.queryByTestId('session-usage')).toBeNull();
    expect(document.body.textContent).not.toContain('$');
    const menu = await openMenu(user);
    const labels = within(menu).getAllByRole('menuitem').map((m) => m.textContent ?? '');
    // ticket 632: an action this CLI cannot do is left out (no dimmed explanation row).
    expect(labels.find((l) => l.startsWith('Fork'))).toContain(CHAT_ACTIONS.reasons.forkBySummary('Gemini'));
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem').some((m) => (m.textContent ?? '').startsWith('Show terminal'))).toBe(true); // IDX-1476: a top row
    await user.keyboard('{Escape}');
    await openMenu(user);
    await user.click((await openGroup(user, 'More', 'Copy')).getByRole('option', { name: /Copy resume command/ }));
    expect(await navigator.clipboard.readText()).toBe('gemini --resume abc-123');
  });

  it('shows the title and the model (the project is the tab above) and leaves the mode control to the composer (ticket 58, 230)', () => {
    setup();
    const header = screen.getByRole('banner', { name: 'Chat' });
    expect(header).not.toHaveTextContent('site');
    expect(within(header).getByRole('button', { name: 'Rename chat: Add farewell' })).toBeInTheDocument();
    expect(within(header).queryByText('Big Model')).toBeNull(); // IDX-1183: the model is in the message box, not a header chip
    expect(within(header).queryAllByRole('img', { name: /^Runs on / })).toHaveLength(0); // v5: the agent shows on each reply and in the message box
    expect(within(header).queryByText('Plan only')).toBeNull();
    expect(within(header).queryByRole('button', { name: /Model|Mode/ })).toBeNull();
  });
  it('a popped-out chat window (no tab strip) keeps "project / title"; a quick chat named after itself shows the title once, not "x / x"', () => {
    const box = makeProject({ id: 'p1', name: 'Add farewell', kind: 'sandbox', path: '/s/add-farewell' });
    renderWithIdx(<SessionHeader />, { state: { ...state, windowKind: 'view', projects: { p1: box } } });
    const header = screen.getByRole('banner', { name: 'Chat' });
    expect(within(header).queryByText('/')).toBeNull();
    const repo = makeProject({ id: 'p1', name: 'Add farewell', kind: 'repo', path: '/r/add-farewell' });
    renderWithIdx(<SessionHeader />, { state: { ...state, windowKind: 'view', projects: { p1: repo } } });
    expect(screen.getAllByRole('banner', { name: 'Chat' })[1]).toHaveTextContent(/Add farewell\s*Add farewell/);
  });
  it('in the main window the project is the tab above, so the header shows the title alone (ticket 230)', () => {
    const repo = makeProject({ id: 'p1', name: 'Add farewell', kind: 'repo', path: '/r/add-farewell' });
    renderWithIdx(<SessionHeader />, { state: { ...state, projects: { p1: repo } } });
    const header = screen.getByRole('banner', { name: 'Chat' });
    expect(within(header).queryByText('/')).toBeNull();
    expect(within(header).queryByText('Add farewell', { selector: '[title], span' })).not.toBeNull();
  });

  it('title is inline-editable: Enter renames, Esc cancels', async () => {
    const { user, client, on } = setup();
    on('session.rename', (p) => ({ ...s1, title: p.title as string }));
    await user.dblClick(screen.getByRole('button', { name: 'Rename chat: Add farewell' }));
    const input = screen.getByRole('textbox', { name: 'Chat title' });
    await user.clear(input);
    await user.type(input, 'Farewell helper{Enter}');
    expect(client.calls.at(-1)).toEqual({ method: 'session.rename', params: { sessionId: 's1', title: 'Farewell helper' } });
    expect(screen.getByRole('button', { name: 'Rename chat: Farewell helper' })).toBeInTheDocument();
    await user.dblClick(screen.getByRole('button', { name: 'Rename chat: Farewell helper' }));
    await user.type(screen.getByRole('textbox', { name: 'Chat title' }), ' nope{Escape}');
    expect(client.calls.filter((c) => (c.method as string) === 'session.rename')).toHaveLength(1);
  });
  it('⋯ menu: every action; Pin is live (session.setPinned) and reads Unpin once pinned', async () => {
    const { user, client } = setup();
    const menu = await openMenu(user);
    const names = (m: HTMLElement) => within(m).getAllByRole('menuitem').map((x) => x.textContent?.split(/(?<=[a-z])(?=[A-Z])/)[0]);
    // ticket 632: only rows that can work now, one line each (descriptions are tooltips, still in the accessible text); Copy ▸ and More ▸ open in place.
    expect(names(menu)).toEqual(TOP);
    const pin = within(menu).getByRole('menuitem', { name: /Pin/ });
    expect(pin).not.toHaveAttribute('aria-disabled');
    await user.click(pin);
    expect(client.calls).toContainEqual({ method: 'session.setPinned', params: { sessionId: 's1', pinned: true } });
    expect(within(await openMenu(user)).getByRole('menuitem', { name: /Unpin/ })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await openMenu(user);
    const more = await openGroup(user, 'More');
    expect(more.getByRole('option', { name: /^Copy transcript/ })).toBeInTheDocument();
    expect(more.getAllByRole('option').length).toBeGreaterThan(3);
  });
  it('ticket 632: opens on its first row (Rename), never scrolled to a checked setting further down', async () => {
    const { user } = setup();
    const menu = await openMenu(user);
    expect(within(menu).getAllByRole('menuitem')[0]).toHaveAttribute('data-active');
  });
  it('ticket 632 (W1): at rest the header holds Back / Forward (ticket 697), the title, Chat | Terminal and ⋯ only', async () => {
    setup();
    const header = screen.getByRole('banner', { name: 'Chat' });
    for (const id of ['chat-width-button', 'phone-connect', 'running-badge', 'context-meter']) expect(within(header).queryByTestId(id)).toBeNull();
    expect(header.querySelector('[data-rules-disclosure]')).toBeNull();
    expect(header.querySelector('[data-turn-tag]')).toBeNull();
    // ticket 632: the title's ⌄ "Chat menu" button is gone; ⋯ is the one way in.
    expect(within(header).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Back to the previous chat', 'Forward to the next chat', 'Rename chat: Add farewell', 'More chat actions']);
  });
  it('ticket 632 (H3/H6): "Background jobs…" opens the jobs list; the working rules row opens the text that was sent', async () => {
    const done = { type: 'task', taskId: 't1', toolUseId: 'toolu_1', taskType: 'local_bash', description: 'npm test', status: 'completed', background: true, startedAt: 1 };
    const withTask = { ...state, messages: { s1: [...state.messages.s1, makeMessage({ id: 'task:t1', sessionId: 's1', role: 'system', parts: [done as never] })] } };
    const r = renderWithIdx(<SessionHeader />, { state: withTask });
    (r.client.handlers as Record<string, Handler>)['rules.forChat'] = () => ({ channel: 'system-prompt', enabled: true, sent: { at: 1, text: 'SENT PACK', ruleIds: ['a'] }, pending: '' });
    expect(screen.queryByTestId('running-badge')).toBeNull(); // finished only: no chip
    let menu = await openMenu(r.user);
    await r.user.click((await openGroup(r.user, 'More')).getByRole('option', { name: /^Background jobs/ })); // ticket 632: under More ▸
    expect(screen.getByRole('dialog', { name: 'Jobs and sub-agents of this chat' })).toHaveTextContent('npm test');
    await r.user.keyboard('{Escape}');
    r.unmount();
    const r2 = renderWithIdx(<SessionHeader />, { state, client: r.client });
    menu = await openMenu(r2.user);
    await r2.user.click(await (await openGroup(r2.user, 'More')).findByRole('option', { name: /^Working rules sent to this chat/ }));
    expect(await screen.findByText('SENT PACK')).toBeInTheDocument();
  });
  it('ticket 113: the chat menu is the same in a folder, a sandbox and a quick chat (no strip-only items)', async () => {
    const { user, store } = setup();
    const ids = async () => within(await openMenu(user)).getAllByRole('menuitem').map((m) => m.textContent);
    const folder = await ids();
    await user.keyboard('{Escape}');
    act(() => store.setState((s) => ({ projects: { ...s.projects, p1: { ...s.projects.p1!, kind: 'sandbox' as const } } })));
    expect(await ids()).toEqual(folder);
    expect(folder.some((t) => /strip/.test(t ?? ''))).toBe(false);
  });
  it('menu actions reach the host / bridge', async () => {
    const { user, client, store, on } = setup();
    on('session.fork', () => ({ ...s1, id: 's2', title: 'Add farewell (fork)' }));
    on('session.archive', () => ({ ...s1, archived: true }));
    await openMenu(user);
    await user.click((await openGroup(user, 'More', 'Copy')).getByRole('option', { name: /Copy transcript/ }));
    expect(await navigator.clipboard.readText()).toBe('# Add farewell\n\n## You\n\nhi\n\n## Claude\n\nHello.\n');
    await openMenu(user);
    await user.click((await openGroup(user, 'More')).getByRole('option', { name: /^Open in: Finder/ })); // ticket 1600: the targets are rows of the palette's chat actions
    expect(pm().revealInFinder).toHaveBeenCalledWith('/Users/r/site');
    await openMenu(user);
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: /Show terminal/ })); // IDX-1476: a top row
    // ticket 63: a heads-up first (one writer at a time).
    await user.click(within(screen.getByRole('dialog', { name: 'Open in terminal?' })).getByRole('button', { name: 'Open in terminal' }));
    expect(store.getState().terminals.p1?.[0]?.launch).toEqual({ type: 'claude-handoff', sessionId: 's1', remoteControl: false }); // ticket 529: Show terminal is the Chat | Terminal switch
    await user.click(within(await openMenu(user)).getByRole('menuitem', { name: /Fork/ }));
    expect(client.calls).toContainEqual({ method: 'session.fork', params: { sessionId: 's1' } });
    expect(store.getState().activeSessionByProject.p1).toBe('s2');
    act(() => store.setState({ activeSessionByProject: { p1: 's1' } }));
    await user.click(within(await openMenu(user)).getByRole('menuitem', { name: /Archive/ }));
    // Archive hides at once with Undo; the host call waits out the Undo window (see actions.test).
    expect(store.getState().pendingArchive).toEqual({ s1: true });
    expect(client.calls.some((c) => c.method === 'session.archive')).toBe(false);
    expect(store.getState().activeSessionByProject.p1).toBeNull();
  });
  it('Rename in the menu opens the inline editor', async () => {
    const { user } = setup();
    await user.click(within(await openMenu(user)).getByRole('menuitem', { name: /Rename/ }));
    expect(screen.getByRole('textbox', { name: 'Chat title' })).toHaveFocus();
  });
  it('stays shown when the old Settings switch is off, and is absent with no session', () => {
    act(() => usePrefs.getState().update({ sessionHeader: false }));
    const { unmount } = renderWithIdx(<SessionHeader />, { state });
    expect(screen.getByRole('banner', { name: 'Chat' })).toBeTruthy();
    unmount();
    act(() => usePrefs.getState().update({ sessionHeader: true }));
    renderWithIdx(<SessionHeader />, { state: { ...state, activeSessionByProject: { p1: null } } });
    expect(screen.queryByRole('banner', { name: 'Chat' })).toBeNull();
  });
});

describe('ticket 231: chat width control', () => {
  const reset = () => usePrefs.getState().update({ chatWidth: 'auto', chatWidthByProject: {}, chatWidthByWindow: {} });
  // ticket 632 (H7): the header has no width button (⌃⌘W and the chat menu set it); the button lives in the composer when the header is hidden.
  const setupButton = () => renderWithIdx(<ChatWidthButton />, { state });
  it('the width button: picking Full applies at once and is remembered for the project', async () => {
    reset();
    const { user } = setupButton();
    const btn = screen.getByTestId('chat-width-button');
    expect(btn).toHaveAttribute('aria-haspopup', 'menu');
    expect(btn).toHaveAttribute('data-width', 'auto');
    await user.click(btn);
    const menu = screen.getByRole('menu', { name: 'Chat width' });
    expect(within(menu).getAllByRole('menuitemcheckbox').slice(0, 4).map((i) => /^(Auto|Standard|Wide|Full)/.exec(i.textContent ?? '')?.[0])).toEqual(['Auto', 'Standard', 'Wide', 'Full']);
    await user.click(within(menu).getByRole('menuitemcheckbox', { name: /^Full/ }));
    expect(usePrefs.getState().chatWidthByProject).toEqual({ p1: 'full' });
    expect(usePrefs.getState().chatWidth).toBe('auto');
    expect(screen.getByTestId('chat-width-button')).toHaveAttribute('data-width', 'full');
    reset();
  });
  it('Only this window keeps a pick out of the project; Use the Settings default clears picks', async () => {
    reset();
    const { user } = setupButton();
    await user.click(screen.getByTestId('chat-width-button'));
    await user.click(within(screen.getByRole('menu', { name: 'Chat width' })).getByRole('menuitemcheckbox', { name: /Only this window/ }));
    expect(Object.values(usePrefs.getState().chatWidthByWindow)).toEqual(['auto']);
    await user.click(screen.getByTestId('chat-width-button'));
    await user.click(within(screen.getByRole('menu', { name: 'Chat width' })).getByRole('menuitemcheckbox', { name: /^Standard/ }));
    expect(Object.values(usePrefs.getState().chatWidthByWindow)).toEqual(['standard']);
    expect(usePrefs.getState().chatWidthByProject).toEqual({});
    await user.click(screen.getByTestId('chat-width-button'));
    await user.click(within(screen.getByRole('menu', { name: 'Chat width' })).getByRole('menuitem', { name: /Use the Settings default/ }));
    expect(usePrefs.getState().chatWidthByWindow).toEqual({});
    expect(screen.getByTestId('chat-width-button')).toHaveAttribute('data-width', 'auto');
    reset();
  });
  it('the chat menu lists Chat width with the same choices', async () => {
    reset();
    const { user } = setup();
    const menu = await openMenu(user);
    void menu;
    const all = await openGroup(user, 'More'); // ticket 1600: Chat width is one of the palette's chat actions; its choices are rows "Chat width: Wide"
    expect(await all.findByRole('option', { name: /^Chat width: Wide/ })).toBeInTheDocument();
    reset();
  });
});

describe('IDX-293: how new chats open (ticket 639: the project menu, Project settings ▸)', () => {
  it('says what happens and why, and offers Always Chat / Always Terminal / Same as last time / Follow Settings', () => {
    usePrefs.getState().update({ ...DEFAULT_PREFS });
    const p = makeProject({ id: 'p1', name: 'site', kind: 'repo' });
    const row = () => findMenuEntry(placeMenu(p, { archivedCount: () => 0 } as never, { openIn: () => [] }), 'surface')!;
    expect(row().label).toBe('New chats here');
    expect(row().tooltip).toBe('Opens as Chat \u00b7 same as last time (none yet in this project)');
    const choices = () => (row().submenu ?? []).flatMap((e) => (e.kind === 'item' ? [[e.label, e.checked === true] as const] : []));
    expect(choices()).toEqual([['Always Chat', false], ['Always Terminal', false], ['Same as last time', false], ['Follow Settings', true]]);
    findMenuEntry(placeMenu(p, { archivedCount: () => 0 } as never, { openIn: () => [] }), 'surface-terminal')!.onSelect();
    expect(usePrefs.getState().chatSurfaceByProject).toEqual({ p1: 'terminal' });
    expect(row().tooltip).toBe('Opens as Terminal \u00b7 always, set for this project');
    findMenuEntry(row().submenu ?? [], 'surface-last')!.onSelect();
    usePrefs.getState().update({ lastSurfaceByProject: { p1: 'terminal' } });
    expect(row().tooltip).toBe('Opens as Terminal \u00b7 same as last time in this project');
    findMenuEntry(row().submenu ?? [], 'surface-follow')!.onSelect();
    expect(usePrefs.getState().chatSurfaceByProject).toEqual({});
    usePrefs.getState().update({ ...DEFAULT_PREFS });
  });
  it('the chat menu no longer has it (one place: the project menu)', async () => {
    const { user } = setup();
    await openMenu(user);
    const all = await openGroup(user, 'More');
    expect(all.queryByRole('option', { name: /^New chats here/ })).toBeNull();
  });
});

describe('ticket 925: an errored chat names its state in the header', () => {
  it('says Failed after the error left Needs you (seen), not a blank header, and not Needs you', () => {
    const err = makeSession({ id: 's1', projectId: 'p1', title: 'Run the invoice tests', providerSessionId: 'prov-1', status: 'error' });
    renderWithIdx(<SessionHeader />, { state: { ...state, sessions: { s1: err }, attention: [] } });
    // IDX-1158: the status pill says it (the bare tag word is gone).
    const pill = within(screen.getByRole('banner', { name: 'Chat' })).getByTestId('chat-status-pill');
    expect(pill).toHaveAttribute('data-state', 'error');
    expect(pill).toHaveTextContent('Failed');
    expect(screen.queryByRole('img', { name: 'Needs you' })).toBeNull();
  });
  it('a calm finished chat still has no tag', () => {
    renderWithIdx(<SessionHeader />, { state });
    expect(screen.getByRole('banner', { name: 'Chat' }).querySelector('[data-turn-tag]')).toBeNull();
  });
});

describe('IDX-1183 (R2A2): a long title ends in an ellipsis and carries its full text on hover', () => {
  it('the title cell truncates (one line, ellipsis) and, once cut, its hover title is the whole title; the CLI and pill never shrink', () => {
    const long = 'Review the checkout flow end to end and list every place the cart total is computed twice across the whole application';
    const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => 900 });
    try {
      renderWithIdx(<SessionHeader />, { state: { ...state, sessions: { s1: makeSession({ ...s1, title: long, titleFull: long, status: 'needs_you' }) } } });
      const header = screen.getByRole('banner', { name: 'Chat' });
      // IDX-1207: cut in the middle (head ellipsized, the last characters kept); the hover title is the whole title.
      const cell = within(header).getByRole('button', { name: /^Rename chat/ }).querySelector('[data-middle-title]')!;
      expect(cell.textContent).toBe(long);
      // IDX-1467: the kept tail starts at a word ("application"), never mid-word.
      expect(cell.lastElementChild?.textContent).toBe('application');
      expect(cell).toHaveAttribute('title', long);
      expect(within(header).getByTestId('chat-status-pill')).toHaveClass('shrink-0');
    } finally {
      if (scroll) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', scroll); else delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollWidth;
    }
  });
});

describe('IDX-1183 (R2A2): the status pill stays at every width (it was gone at 1280 and 1024)', () => {
  it('in a 400 px header a chat that needs you and a failed chat still show their pill; the come-back flag is what gives way', () => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 400 });
    try {
      for (const [status, word] of [['needs_you', 'Needs you'], ['error', 'Failed']] as const) {
        const { unmount } = renderWithIdx(<SessionHeader />, { state: { ...state, sessions: { s1: makeSession({ ...s1, status }) } } });
        expect(within(screen.getByRole('banner', { name: 'Chat' })).getByTestId('chat-status-pill')).toHaveTextContent(word);
        unmount();
      }
    } finally { delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth; }
  });
});

describe('IDX-1183: the header says little after the title, and rename gives focus back', () => {
  it('UX-25: after a rename (click the title, type, Enter) focus goes to the message box, not the page body', async () => {
    const { user, store } = setup();
    const before = store.getState().composerFocus;
    await user.dblClick(screen.getByRole('button', { name: /^Rename chat/ }));
    await user.keyboard('{Control>}a{/Control}New name{Enter}');
    await waitFor(() => expect(store.getState().composerFocus).toBeGreaterThan(before));
  });
  it('after the title the header holds only the CLI mark and, when a chat needs you, one status pill: no model, mode, branch, link, label or meter chip (R2A2)', () => {
    setup();
    const header = screen.getByRole('banner', { name: 'Chat' });
    expect(header.querySelector('[data-header-more]')).toBeNull();
    for (const sel of ['[data-model-chip]', '[data-branch-badge]', '[data-testid="link-chips"]', '[data-testid="chat-header-meter"]', '[data-testid="checklist-chip"]', '[data-testid="running-badge"]', '[data-testid="phone-chip"]', '[data-mode-chip]']) expect(header.querySelector(sel)).toBeNull();
    expect(header.querySelectorAll('[data-cli-mark], [data-testid="chat-status-pill"], [data-turn-tag]').length).toBeLessThanOrEqual(2);
  });
  it('a chat that needs you shows the CLI and ONE pill, and a come-back flag does not add a third item', () => {
    const waiting = makeSession({ ...s1, status: 'needs_you' });
    renderWithIdx(<SessionHeader />, { state: { ...state, sessions: { s1: waiting } } });
    const header = screen.getByRole('banner', { name: 'Chat' });
    expect(within(header).getAllByTestId('chat-status-pill')).toHaveLength(1);
    expect(header.querySelectorAll('[data-cli-mark], [data-testid="chat-status-pill"], [data-turn-tag]').length).toBeLessThanOrEqual(2);
  });
});

describe('the header names the chat at every width', () => {
  const original = window.matchMedia;
  afterEach(() => { window.matchMedia = original; });
  it('at a wide window an auto-named chat with two asks still reads its name, never first ask to latest ask', () => {
    mockMatchMedia((q) => q.includes('min-width'));
    const auto = makeSession({ id: 's1', projectId: 'p1', title: 'Fix the login redirect', titleSource: 'auto-local' });
    const messages = { s1: [
      makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('Fix the login redirect')] }),
      makeMessage({ id: 'u2', sessionId: 's1', role: 'user', parts: [textPart('Now also add tests for the logout path please')] }),
    ] };
    renderWithIdx(<SessionHeader />, { state: { ...state, sessions: { s1: auto }, messages } });
    expect(screen.getByRole('button', { name: /^Rename chat: Fix the login redirect$/ })).toBeInTheDocument();
  });
});

describe('IDX-1467: the header title tail starts at a word', () => {
  it('never cuts the kept tail inside a word', () => {
    const tail = (t: string) => t.slice(titleTailStart(t));
    expect(tail('Sidebar shows a chat twice after rename')).toBe('after rename');
    expect(tail('Fix the upload retry that loops forever in Safari')).toBe('in Safari');
    expect(tail('Make the checkout total match everywhere')).toBe('everywhere');
    // the word it cut is longer than tailMaxChars: the tail starts at the next word instead
    expect(tail('Rename supercalifragilisticexpialidocious now')).toBe('now');
    // one unbroken word: the plain tail
    const word = 'AVeryLongUnbrokenTitleWithoutAnySpaces';
    expect(tail(word)).toBe(word.slice(-HEADER_TITLE.tailChars));
    // a cut that already falls on a space keeps the plain tail
    expect(tail('abcdefgh abcdefgh')).toBe('abcdefgh');
    for (const t of ['Sidebar shows a chat twice after rename', 'Fix the upload retry that loops forever in Safari']) expect(tail(t).length).toBeLessThanOrEqual(HEADER_TITLE.tailMaxChars);
  });
});

describe('IDX-1207: the header title never collapses', () => {
  it('a long title keeps a 12-character floor and is cut in the middle; a short one is its own width', () => {
    const long = makeSession({ ...s1, title: 'Fix the upload retry that loops forever in Safari' });
    const { unmount } = renderWithIdx(<SessionHeader />, { state: { ...state, sessions: { s1: long } } });
    const title = screen.getByTestId('header-title');
    expect(title.parentElement).toHaveClass('min-w-header-title-min');
    expect(title.querySelector('[data-middle-title]')?.lastElementChild?.textContent).toBe('in Safari');
    unmount();
    renderWithIdx(<SessionHeader />, { state: { ...state, sessions: { s1: makeSession({ ...s1, title: 'Short one' }) } } });
    expect(screen.getByTestId('header-title').parentElement).not.toHaveClass('min-w-header-title-min');
    expect(screen.getByTestId('header-title').querySelector('[data-middle-title]')).toBeNull();
  });
});

describe('ticket 1758: Copy chat reference in the header menu', () => {
  it('copies the Markdown idx://chat link with the title, and nothing else (ticket 1884); the card\'s Chat ID row still copies only the id', async () => {
    const { user } = setup();
    await openMenu(user);
    await user.click((await openGroup(user, 'More', 'Copy')).getByRole('option', { name: 'Copy chat reference' }));
    expect(await navigator.clipboard.readText()).toBe('[Add farewell](idx://chat/s1)');
  });
});

describe('ticket 1708: the chat ID card under the title', () => {
  it('a click opens a card with the chat ID and the resume command, each with Copy', async () => {
    const { user } = setup();
    expect(screen.queryByTestId('chat-id-card')).toBeNull();
    await user.click(screen.getByTestId('header-title'));
    const card = screen.getByTestId('chat-id-card');
    expect(within(card).getByTestId('chat-id-row')).toHaveTextContent('s1');
    expect(within(card).getByTestId('chat-resume-row')).toHaveTextContent('prov-1');
    await user.click(within(card).getByTestId('chat-id-row-copy'));
    expect(await navigator.clipboard.readText()).toBe('s1');
    await user.click(within(card).getByTestId('chat-resume-row-copy'));
    expect(await navigator.clipboard.readText()).toContain('prov-1');
  });
  it('Enter on the focused title opens it, Esc closes it and focus goes back to the title', async () => {
    const { user } = setup();
    const title = screen.getByTestId('header-title');
    title.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('chat-id-card')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('chat-id-card')).toBeNull());
    expect(title).toHaveFocus();
  });
  it('a chat with no resume command shows only the ID row; Rename in the card opens the title editor', async () => {
    const none = makeSession({ ...s1, providerSessionId: undefined });
    renderWithIdx(<SessionHeader />, { state: { ...state, sessions: { s1: none } } });
    const { default: userEvent } = await import('@testing-library/user-event');
    const user = userEvent.setup();
    await user.click(screen.getByTestId('header-title'));
    expect(screen.queryByTestId('chat-resume-row')).toBeNull();
    await user.click(screen.getByTestId('chat-id-rename'));
    expect(screen.getByRole('textbox', { name: 'Chat title' })).toBeInTheDocument();
  });
  it('ticket 1802: Copy and Rename sit in the one ID row (a kit Row), on one line, not loose', async () => {
    const { user } = setup();
    await user.click(screen.getByTestId('header-title'));
    const row = within(screen.getByTestId('chat-id-card')).getByTestId('chat-id-row');
    expect(row).toHaveAttribute('data-kit', 'row');
    expect(within(row).getByTestId('chat-id-row-copy')).toBeInTheDocument();
    expect(within(row).getByTestId('chat-id-rename')).toBeInTheDocument();
    expect(within(row).getByTestId('chat-id-rename').parentElement).toBe(within(row).getByTestId('chat-id-row-copy').parentElement);
  });
  it('ticket 1802: while renaming, the field takes the header room (w-full) and the row grows; the start of the title is in view', async () => {
    const { user } = setup();
    await user.dblClick(screen.getByTestId('header-title'));
    const input = screen.getByRole('textbox', { name: 'Chat title' }) as HTMLInputElement;
    expect(input.className).toMatch(/\bw-full\b/);
    expect(screen.getByTestId('header-title-row').className).toMatch(/\bflex-1\b/);
    expect(input.scrollLeft).toBe(0);
  });
  it('the title still renames on a double click', async () => {
    const { user } = setup();
    await user.dblClick(screen.getByTestId('header-title'));
    expect(screen.getByRole('textbox', { name: 'Chat title' })).toBeInTheDocument();
    expect(screen.queryByTestId('chat-id-card')).toBeNull();
  });
});
