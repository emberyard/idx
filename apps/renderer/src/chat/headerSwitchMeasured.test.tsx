import { CHAT_TERMINAL, TOP_BAR, keysFor } from '#config';
import { act, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createFakeHost } from '../test/fakeHost';
import { formatShortcut } from '../lib/format';
import { MeasuredChip } from './MeasuredChip';
import { SessionHeader } from './SessionHeader';

const s1 = makeSession({ id: 's1', projectId: 'p1', title: 'Add farewell', providerSessionId: 'prov-1' });
const base = {
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) },
  sessions: { s1 },
};
const said = [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hi')] }), makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('ok')] })];
const worked = makeMessage({ id: 'turn:1', sessionId: 's1', role: 'system', parts: [{ type: 'worked', durationMs: 65_000, toolCount: 3 }], ts: 9 });

describe('IDX-1570: the Chat | Terminal switch', () => {
  it('is two words in one radio group, not two icons, with the shortcut in each hover text', () => {
    renderWithIdx(<SessionHeader />, { state: { ...base, messages: { s1: said } } });
    const group = within(screen.getByRole('banner', { name: 'Chat' })).getByRole('radiogroup', { name: CHAT_TERMINAL.copy.switchLabel });
    const radios = [...group.querySelectorAll('[role=radio]')];
    expect(radios.map((r) => r.textContent)).toEqual(['Chat', 'Terminal']);
    expect(radios[1]!.getAttribute('aria-description')).toContain(`(${formatShortcut(keysFor('chat.showTerminal'))})`);
    expect(radios[0]!.getAttribute('aria-description')).toContain(`(${formatShortcut(keysFor('chat.back'))})`);
  });
});

describe('IDX-1570: the measured chip', () => {
  // ticket 1944: the chip left the header; Details ▸ Overview draws it.
  it('shows the chat total (time and steps) once something is measured', async () => {
    const client = createFakeHost();
    (client.handlers as Record<string, unknown>)['session.measured'] = () => ({ turns: 1, ms: 65_000, steps: 3 });
    renderWithIdx(<MeasuredChip sessionId="s1" withSteps />, { client, state: { ...base, messages: { s1: [...said, worked] } } });
    expect((await screen.findByTestId('chat-measured')).textContent).toContain('3 steps');
  });
  it('is not there while nothing is measured', async () => {
    renderWithIdx(<MeasuredChip sessionId="s1" withSteps />, { state: { ...base, messages: { s1: said } } });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('chat-measured')).toBeNull();
  });
  it('the row width that drops it is a config number', () => {
    expect(TOP_BAR.measuredFromRow).toBeGreaterThan(0);
  });
});
