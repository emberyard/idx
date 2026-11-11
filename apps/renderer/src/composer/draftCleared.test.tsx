import { act, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { COMPOSER } from '#config';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';

const state = () => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) },
  messages: { s1: [makeMessage({ sessionId: 's1', role: 'user', parts: [textPart('earlier prompt')] })] },
});
const box = () => screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;

describe('IDX-1183 UX-37: Esc Esc says how to get the draft back', () => {
  it('shows "Draft cleared · ↑ to restore", then Up restores it and the line goes', async () => {
    const { user } = renderWithIdx(<Composer />, { state: state() });
    await user.type(box(), 'a long draft I would miss');
    await user.keyboard('{Escape}{Escape}');
    expect(box()).toHaveValue('');
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent(COMPOSER.draftCleared.text);
    await user.keyboard('{ArrowUp}');
    expect(box()).toHaveValue('a long draft I would miss');
    expect(document.querySelector('[data-draft-cleared]')).toBeNull();
  });
  it('the line goes by itself after a few seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { user } = renderWithIdx(<Composer />, { state: state() });
      await user.type(box(), 'draft');
      await user.keyboard('{Escape}{Escape}');
      expect(document.querySelector('[data-draft-cleared]')).not.toBeNull();
      act(() => { vi.advanceTimersByTime(COMPOSER.draftCleared.ms + 100); });
      expect(document.querySelector('[data-draft-cleared]')).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});
