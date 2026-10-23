import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { ProfilePicker } from '../composer/Pickers';
import { makeProfile, makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { sanitizePrefs, usePrefs } from '../theme/prefs';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const personal = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });
const gemini = makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const cursor = makeProfile({ id: 'cursor', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' });

beforeEach(() => usePrefs.setState(sanitizePrefs({})));

describe('IDX-459: Cursor is a provider in the account picker, next to Claude and Gemini', () => {
  it('lists a Cursor group with the built-in Cursor account, and never marks it as billed per token', async () => {
    const { user } = renderWithIdx(<ProfilePicker />, {
      state: { activeProjectId: PROJECT, projects: { [PROJECT]: makeProject({ id: PROJECT }) }, profiles: [personal, gemini, cursor], draft: { model: null, mode: 'ask', profileId: 'cursor' } },
    });
    const trigger = screen.getByRole('button', { name: 'Account: Cursor' });
    await user.click(trigger);
    const menu = screen.getByRole('menu');
    for (const head of ['Claude', 'Gemini CLI']) expect(within(menu).getByText(head)).toBeInTheDocument();
    expect(within(menu).getAllByText('Cursor')).toHaveLength(2); // the group heading and the account row
    const row = within(menu).getByRole('menuitemcheckbox', { name: /^Cursor/ });
    expect(row).toHaveAttribute('aria-checked', 'true');
    expect(row).not.toHaveTextContent(/per token/i);
  });
});
