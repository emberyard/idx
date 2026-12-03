import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';

// IDX-1579: while a reply runs the toolbar shows round icon-only buttons; each one must say what it is, on hover and to a screen reader.
describe('IDX-1579: every icon-only button in the send family has a name and a hover name', () => {
  it('Send and Stop (Send now and Correct course are in the Send menu)', async () => {
    const { user } = renderWithIdx(<Composer />, { state: {
      activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', kind: 'claude' }) },
      messages: { s1: [makeMessage({ sessionId: 's1', role: 'user', parts: [textPart('earlier prompt')] })] },
    } });
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'change of plan');
    const group = document.querySelector('[data-actions]') as HTMLElement;
    const buttons = within(group).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Send', 'Stop']);
    for (const b of buttons) {
      const name = b.getAttribute('aria-label') ?? b.textContent ?? '';
      expect(name.trim(), 'accessible name').not.toBe('');
      await user.hover(b);
      const tip = await screen.findByRole('tooltip');
      expect(tip.textContent?.trim() ?? '', `hover name of ${name}`).not.toBe('');
      await user.unhover(b);
    }
  });
});
