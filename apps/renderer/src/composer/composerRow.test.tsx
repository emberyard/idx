import { COMPOSER } from '#config';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeProject, makeProfile, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';

const chat = (status: 'working' | 'idle') => ({
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', name: 'Outreach console', path: '/r' }) },
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
  profiles: [makeProfile({ id: 'personal', label: 'Personal' })],
});

describe('the message box: one row of controls inside it (v5)', () => {
  it('holds the plus and the mode at the left, then the ring, the model chip, the mic and send at the right, and nothing sits under the box', () => {
    renderWithIdx(<Composer />, { state: chat('idle') });
    const form = screen.getByRole('form', { name: 'Composer' });
    const row = within(form).getByRole('group', { name: 'Message options' });
    expect(row.closest('.composer-surface')).not.toBeNull();
    expect(within(row).getByRole('button', { name: COMPOSER.plusMenu })).toBeInTheDocument();
    expect(row.querySelector('[data-picker="profile"]')).toBeNull();
    expect(row.querySelector('[data-picker="model"]')).not.toBeNull();
    expect(row.querySelector('[data-picker="mode"]')).not.toBeNull();
    expect(row.querySelector('[data-dictation]')).not.toBeNull();
    expect(row.querySelector('[data-send]')).not.toBeNull();
    // No second row of chips under the box.
    expect(form.querySelectorAll('[role="group"][aria-label="Message options"]')).toHaveLength(1);
    expect(form.querySelector('.composer-surface ~ [data-status-row]')).toBeNull();
  });

  it('says Reply, or steer while it works while a turn runs, and the stop button takes the send slot', () => {
    renderWithIdx(<Composer />, { state: chat('working') });
    expect(screen.getByPlaceholderText('Reply, or steer while it works…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
  });

  it('the context ring is always in the row, empty and named when nothing is used yet', () => {
    renderWithIdx(<Composer />, { state: chat('idle') });
    expect(screen.getByTestId('context-ring')).toHaveAttribute('data-tone', 'unknown');
  });
});
