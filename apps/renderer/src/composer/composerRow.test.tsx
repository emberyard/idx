import { COMPOSER } from '#config';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CompareDialogHost } from '../compare/CompareDialog';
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

afterEach(() => {
  if (document.querySelector('[role="dialog"]')) fireEvent.keyDown(window, { key: 'Escape' });
});

describe('the message box: one row of controls inside it (v5)', () => {
  it('holds the plus and the mode at the left, then the ring, the model chip, the mic and send at the right, and nothing sits under the box', () => {
    const plan = chat('idle');
    plan.sessions.s1 = { ...plan.sessions.s1, permissionMode: 'plan' }; // ticket 1877: the mode shows when it is not the usual one
    renderWithIdx(<Composer />, { state: plan });
    const form = screen.getByRole('form', { name: 'Composer' });
    const row = within(form).getByRole('group', { name: 'Message options' });
    expect(row.closest('.composer-surface')).not.toBeNull();
    expect(within(row).getByRole('button', { name: COMPOSER.plusMenu })).toBeInTheDocument();
    expect(row.querySelector('[data-picker="profile"]')).toBeNull();
    expect(row.querySelector('[data-picker="all"]')).not.toBeNull();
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

  it('offers Try several ways from the plus menu, and never a chip in the row', async () => {
    const { user } = renderWithIdx(<><Composer /><CompareDialogHost /></>, { state: chat('idle') });
    const form = screen.getByRole('form', { name: 'Composer' });
    const row = within(form).getByRole('group', { name: 'Message options' });
    const names = () => [...within(row).getAllByRole('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent);
    const before = names();
    expect(within(row).queryByRole('button', { name: TRY_N_WAYS.copy.menu })).toBeNull();
    expect(within(row).queryByRole('button', { name: TRY_N_WAYS.copy.box })).toBeNull();
    expect(form.querySelector('[data-try-ways]')).toBeNull();
    await user.click(within(row).getByRole('button', { name: COMPOSER.plusMenu }));
    await user.click(await screen.findByRole('menuitem', { name: TRY_N_WAYS.copy.menu }));
    expect(await screen.findByRole('dialog', { name: TRY_N_WAYS.copy.title })).toBeInTheDocument();
    expect(screen.getByPlaceholderText(TRY_N_WAYS.copy.taskPlaceholder)).toHaveValue('');
    expect(names()).toEqual(before);
    expect(form.querySelector('[data-try-ways]')).toBeNull();
  });

  it('a typed draft keeps the same row and the dialog opens on that text', async () => {
    const { user } = renderWithIdx(<><Composer /><CompareDialogHost /></>, { state: chat('idle') });
    const form = screen.getByRole('form', { name: 'Composer' });
    const row = within(form).getByRole('group', { name: 'Message options' });
    const names = () => [...within(row).getAllByRole('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent);
    const before = names();
    await user.type(within(form).getByRole('textbox', { name: 'Message' }), 'Add a flag');
    expect(names()).toEqual(before);
    expect(form.querySelector('[data-try-ways]')).toBeNull();
    expect(within(row).queryByRole('button', { name: TRY_N_WAYS.copy.box })).toBeNull();
    await user.click(within(row).getByRole('button', { name: COMPOSER.plusMenu }));
    await user.click(await screen.findByRole('menuitem', { name: TRY_N_WAYS.copy.menu }));
    const task = await screen.findByRole('textbox', { name: TRY_N_WAYS.copy.taskLabel });
    expect(task).toHaveValue('Add a flag');
    expect(task).not.toHaveAttribute('placeholder');
  });
});
