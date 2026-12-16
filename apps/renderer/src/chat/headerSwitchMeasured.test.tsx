import { CHAT_TERMINAL, TOP_BAR, keysFor } from '#config';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createFakeHost } from '../test/fakeHost';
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
    expect(radios[1]!.getAttribute('aria-description')).toContain(`(${keysFor('chat.showTerminal')})`);
    expect(radios[0]!.getAttribute('aria-description')).toContain(`(${keysFor('chat.back')})`);
  });
});

describe('IDX-1570: the measured chip', () => {
  it('shows the chat total (time and steps) before the switch (ticket 1771) once something is measured', async () => {
    const client = createFakeHost();
    (client.handlers as Record<string, unknown>)['session.measured'] = () => ({ turns: 1, ms: 65_000, steps: 3 });
    renderWithIdx(<SessionHeader />, { client, state: { ...base, messages: { s1: [...said, worked] } } });
    const chip = await screen.findByTestId('chat-measured');
    expect(chip.textContent).toContain('3 steps');
    const header = screen.getByRole('banner', { name: 'Chat' });
    const sw = within(header).getByRole('radiogroup', { name: CHAT_TERMINAL.copy.switchLabel });
    expect(chip.compareDocumentPosition(sw) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('is not there while nothing is measured', async () => {
    renderWithIdx(<SessionHeader />, { state: { ...base, messages: { s1: said } } });
    await waitFor(() => expect(screen.getByRole('radiogroup', { name: CHAT_TERMINAL.copy.switchLabel })).toBeInTheDocument());
    expect(screen.queryByTestId('chat-measured')).toBeNull();
  });
  it('the row width that drops it is a config number', () => {
    expect(TOP_BAR.measuredFromRow).toBeGreaterThan(0);
  });
});
