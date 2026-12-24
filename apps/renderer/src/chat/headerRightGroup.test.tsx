import { CHAT_TERMINAL, TOP_BAR } from '#config';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { mockMatchMedia } from '../test/media';
import { renderWithIdx } from '../test/render';
import { AppShell } from '../shell/AppShell';
import { TopBar } from '../shell/TopBar';
import { SessionHeader } from './SessionHeader';

// ticket 1771: the header's left is the name; Worked text, the Chat | Terminal switch and the panel buttons are one right group.
const s1 = makeSession({ id: 's1', projectId: 'p1', title: 'Add farewell', providerSessionId: 'prov-1' });
const worked = makeMessage({ id: 'turn:1', sessionId: 's1', role: 'system', parts: [{ type: 'worked', durationMs: 65_000, toolCount: 3 }], ts: 9 });
const base = {
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, windowProjectIds: ['p1'],
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) },
  sessions: { s1 },
  messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hi')] }), makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('ok')] }), worked] },
};
const host = () => {
  const client = createFakeHost();
  (client.handlers as Record<string, unknown>)['session.measured'] = () => ({ turns: 1, ms: 65_000, steps: 3 });
  return client;
};
const ui = <AppShell topBar={<TopBar />} sidebar={<nav>side</nav>} panel={null} main={<SessionHeader />} />;

describe('ticket 1771: the chat header in the top bar', () => {
  it('holds the Chat | Terminal switch, then the panel buttons, in the right group; the name stays on the left alone', async () => {
    mockMatchMedia(() => true);
    renderWithIdx(ui, { client: host(), state: base });
    const right = await screen.findByTestId('header-right');
    const sw = within(right).getByRole('radiogroup', { name: CHAT_TERMINAL.copy.switchLabel });
    expect(within(right).queryByTestId('chat-measured')).toBeNull(); // ticket 1944: the time is in Details, not the header
    const panels = within(right).getByTestId('panel-toggles');
    expect(sw.compareDocumentPosition(panels) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // then the panel buttons
    const more = within(right).getByRole('button', { name: 'More chat actions' });
    expect(panels.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The left (the slot) has the name and nothing else.
    const left = screen.getByTestId('topbar-chat');
    expect(within(left).getByTestId('header-title')).toBeInTheDocument();
    expect(left.querySelector('[data-testid=chat-measured]')).toBeNull();
    expect(left.querySelector('[role=radiogroup]')).toBeNull();
    expect(left.querySelector('button:not([data-testid=header-title])')).toBeNull();
  });

  it('the Worked text goes before the panel names do (the width that drops it is above the one that drops them)', () => {
    expect(TOP_BAR.measuredFrom).toBeGreaterThan(TOP_BAR.panelLabelsFrom);
  });
});

describe('ticket 1832: the header right side is one calm row', () => {
  it('the chat facts group sits before the switch; Chat | Terminal is flat', async () => {
    mockMatchMedia(() => true);
    renderWithIdx(ui, { client: host(), state: base });
    const right = await screen.findByTestId('header-right');
    const facts = within(right).getByTestId('header-facts');
    const sw = within(right).getByRole('radiogroup', { name: CHAT_TERMINAL.copy.switchLabel });
    expect(facts.compareDocumentPosition(sw) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(sw.getAttribute('data-look')).toBe('flat');
    expect(sw.className).not.toMatch(/\bborder\b/);
    expect(sw.getAttribute('data-size')).toBe('sm');
  });
});

describe('ticket 1771: a header that is not in the bar (column, pop-out)', () => {
  it('draws the same right group: the switch, then ⋯', async () => {
    renderWithIdx(<SessionHeader />, { client: host(), state: base });
    const right = screen.getByTestId('header-right');
    const sw = within(right).getByRole('radiogroup', { name: CHAT_TERMINAL.copy.switchLabel });
    expect(sw.compareDocumentPosition(within(right).getByRole('button', { name: 'More chat actions' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(screen.getByRole('banner', { name: 'Chat' })).getByTestId('header-title').closest('[data-testid=header-right]')).toBeNull();
  });
});
