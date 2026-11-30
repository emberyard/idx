import { fireEvent, screen, within } from '@testing-library/react';
import { size } from '@idx/tokens';
import { afterEach, describe, expect, it } from 'vitest';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import type { CompareRun } from '../host/rpc';
import { makeProfile } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { CompareDialogHost, openCompare } from './CompareDialog';
import { currentTryId, resetTryHide } from './tryHide';

const C = TRY_N_WAYS.copy;

const BANNED = /Try N ways|worktree|\bquota\b|Account default|\(claude\)|\(gemini\)|\(cursor\)|\bbranch\b|\bgit\b|\bcommits?\b/i;

afterEach(() => {
  resetTryHide();
  if (document.querySelector('[role="dialog"]')) fireEvent.keyDown(window, { key: 'Escape' });
});

function host(copies: boolean, profiles = [makeProfile({ id: 'personal', label: 'Personal', provider: 'claude' })]) {
  const client = createFakeHost({ 'compare.canCopy': async () => ({ copies }) });
  const view = renderWithIdx(<CompareDialogHost />, { client, state: { profiles } });
  openCompare('p1', copies ? 'Add a flag' : '');
  return { ...view, client };
}

describe('Try several ways dialog', () => {
  it('fits its content in the small dialog, with the footer last', async () => {
    host(true);
    const dialog = await screen.findByRole('dialog', { name: C.title });
    expect(dialog).toHaveAttribute('data-size', 'md');
    expect(dialog.className).toContain('max-w-dialog');
    expect(dialog.className).not.toContain('h-settings-dialog');
    expect(Number.parseInt(size.dialog, 10)).toBeLessThanOrEqual(560);
    const footer = dialog.querySelector('[data-dialog-footer]');
    expect(footer).not.toBeNull();
    expect(footer!.nextElementSibling).toBeNull();
    expect(dialog.querySelector('[data-compare-list]')).toBeNull();
    expect(await screen.findByText(C.copiesLine)).toBeInTheDocument();
    expect(screen.getByText(C.usage(3))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: C.start(3) })).toBeEnabled();
    expect(screen.queryByRole('textbox', { name: C.setupLabel })).toBeNull();
    expect(dialog.textContent ?? '').not.toMatch(BANNED);
  });

  it('a project that cannot be copied says each agent answers on its own', async () => {
    host(false);
    expect(await screen.findByText(C.answersLine)).toBeInTheDocument();
    expect(screen.queryByText(C.copiesLine)).toBeNull();
    const task = screen.getByPlaceholderText(C.taskPlaceholder);
    expect(task).toHaveValue('');
    expect(task).toHaveAttribute('rows', '3');
    expect(screen.getByRole('button', { name: C.start(3) })).toBeDisabled();
  });

  it('Options stays closed until opened, and holds the two optional commands', async () => {
    const { user } = host(true);
    await screen.findByRole('dialog', { name: C.title });
    expect(screen.queryByRole('textbox', { name: C.setupLabel })).toBeNull();
    await user.click(screen.getByRole('button', { name: C.options }));
    expect(await screen.findByRole('textbox', { name: C.setupLabel })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: C.checkLabel })).toBeInTheDocument();
    expect(screen.getByText(C.setupHint)).toBeInTheDocument();
    expect(screen.getByText(C.checkHint)).toBeInTheDocument();
  });

  it('shows three different agents, and stays between 2 and 6', async () => {
    const { user } = host(true, [
      makeProfile({ id: 'c', label: 'Personal', provider: 'claude' }),
      makeProfile({ id: 'g', label: 'Work', provider: 'gemini' }),
      makeProfile({ id: 'u', label: 'Desk', provider: 'cursor' }),
    ]);
    const dialog = await screen.findByRole('dialog', { name: C.title });
    const chips = within(dialog).getAllByRole('button', { name: /^Model:/ });
    expect(chips.map((b) => b.getAttribute('aria-label'))).toEqual(['Model: Claude', 'Model: Gemini', 'Model: Cursor']);
    expect(screen.getAllByRole('button', { name: C.removeRun })).toHaveLength(3);
    await user.click(screen.getAllByRole('button', { name: C.removeRun })[0]!);
    expect(screen.queryByRole('button', { name: C.removeRun })).toBeNull();
    expect(screen.getByRole('button', { name: C.start(2) })).toBeInTheDocument();
    expect(screen.getByText(C.usage(2))).toBeInTheDocument();
    for (let n = 2; n < 6; n++) await user.click(screen.getByRole('button', { name: C.addAnother }));
    expect(screen.queryByRole('button', { name: C.addAnother })).toBeNull();
    expect(screen.getByRole('button', { name: C.start(6) })).toBeInTheDocument();
    expect(screen.getByText(C.usage(6))).toBeInTheDocument();
    expect((dialog.textContent ?? '')).not.toMatch(/\(claude\)|\(gemini\)|\(cursor\)|Account default|Run 1/);
  });

  it('a failed start is written in the dialog, and the dialog stays usable', async () => {
    const { user, client } = host(true);
    client.handlers['compare.start'] = () => { throw new Error('This git project has no commits yet, so there is nothing to copy.'); };
    await user.click(await screen.findByRole('button', { name: C.start(3) }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveAttribute('data-compare-error');
    expect(alert).toHaveTextContent(C.startFailed);
    expect(alert.textContent ?? '').not.toMatch(/\bgit\b|\bcommits?\b/i);
    expect(screen.getByRole('dialog', { name: C.title })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: C.cancel })).toBeEnabled();
    const task = screen.getByRole('textbox', { name: C.taskLabel });
    await user.type(task, '!');
    expect(task).toHaveValue('Add a flag!');
    expect(document.querySelector('[data-toast]')).toBeNull();
  });

  it('a start failure that is already plain words is shown as it is', async () => {
    const { user, client } = host(true);
    client.handlers['compare.start'] = () => { throw new Error('boom'); };
    await user.click(await screen.findByRole('button', { name: C.start(3) }));
    expect(await screen.findByRole('alert')).toHaveTextContent('boom');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('a successful start closes the dialog and opens the try', async () => {
    const { user, client, store } = host(true);
    client.handlers['compare.start'] = async () => ({ id: 'r1' }) as CompareRun;
    await screen.findByRole('dialog', { name: C.title });
    await user.click(screen.getByRole('button', { name: C.options }));
    await user.type(screen.getByRole('textbox', { name: C.setupLabel }), 'pnpm install');
    await user.type(screen.getByRole('textbox', { name: C.checkLabel }), 'pnpm test');
    await user.click(screen.getByRole('button', { name: C.start(3) }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(currentTryId()).toBe('r1');
    expect(store.getState().view).toBe('chat');
    expect(store.getState().activeProjectId).toBe('p1');
    expect(store.getState().rightPanel).not.toEqual({ open: true, tab: 'agents' });
    const call = client.calls.find((c) => c.method === 'compare.start');
    expect(call?.params).toMatchObject({
      projectId: 'p1', task: 'Add a flag', mode: 'code',
      lanes: [{ profileId: 'personal' }, { profileId: 'personal' }, { profileId: 'personal' }],
      installCommand: 'pnpm install', testCommand: 'pnpm test',
    });
  });
});
