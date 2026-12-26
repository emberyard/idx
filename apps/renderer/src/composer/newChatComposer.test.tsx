import { COMPOSER } from '#config';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { NewChatHeading } from '../newchat/NewChatHeading';
import { usePrefs } from '../theme/prefs';
import { Composer } from './Composer';

/** IDX-1162: new chat and message box. */
const personal = makeProfile({ id: 'personal', label: 'Personal' });
const gem = makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const base = { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', kind: 'repo', name: 'Checkout app', path: '/work/checkout-app' }) }, profiles: [personal, gem] };

describe('IDX-1162: new chat and message box', () => {
  it('v5: a new chat in a project says the place once, in the line under the box (project, where it runs, branch); the heading and the row do not repeat it', () => {
    renderWithIdx(<NewChatHeading />, { client: createFakeHost({}), state: base as never });
    expect(screen.getByTestId('new-chat-heading')).not.toHaveTextContent(/Checkout app/);
    expect(screen.queryByTestId('where-project')).toBeNull();
    renderWithIdx(<Composer />, { client: createFakeHost({}), state: { ...base, windowProjectIds: ['p1'], activeSessionByProject: { p1: null }, homeIn: 'p1' } as never });
    const options = screen.getByRole('group', { name: 'Message options' });
    const strip = screen.getByRole('group', { name: COMPOSER.strip.label });
    expect(options.contains(strip)).toBe(false);
    expect(strip.previousElementSibling).toBe(document.querySelector('.composer-surface')); // ticket 1953: under the box
    expect(within(strip).getByRole('button', { name: /Checkout app/ })).toHaveTextContent(/^In Checkout app$/);
    expect(within(strip).queryByRole('button', { name: new RegExp(COMPOSER.strip.thisMac) })).toBeNull(); // ticket 1953: the machine is named only when it is not this Mac
    expect(screen.queryByTestId('in-chip')).toBeNull();
  });
  it('a started chat has no place chip in its option row; nor a place line, with the sidebar open or closed', () => {
    const named = renderWithIdx(<Composer />, { client: createFakeHost({}), state: { ...base, sidebarOpen: true, view: 'chat', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', profileId: 'gem' }) } } as never });
    expect(screen.queryByTestId('in-chip')).toBeNull();
    // ticket 1944: a started chat has nothing above or below its box (its place is in the header).
    expect(screen.queryByRole('group', { name: COMPOSER.strip.label })).toBeNull();
    named.unmount();
    renderWithIdx(<Composer />, { client: createFakeHost({}), state: { ...base, sidebarOpen: false, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', profileId: 'gem' }) } } as never });
    expect(screen.queryByRole('group', { name: COMPOSER.strip.label })).toBeNull();
  });
  it('ticket 1266: a started chat keeps the agent mark (fixed; another agent continues the chat); a new chat can change it', () => {
    const started = renderWithIdx(<Composer />, { client: createFakeHost({}), state: { ...base, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', profileId: 'gem' }) } } as never });
    expect(document.querySelector('[data-picker=model]')).toHaveAttribute('data-locked', 'true');
    expect(document.querySelector('[data-picker=model]')).not.toBeNull();
    started.unmount();
    renderWithIdx(<Composer />, { client: createFakeHost({}), state: { ...base, activeSessionByProject: { p1: null } } as never });
    expect(document.querySelector('[data-picker=model]')).not.toHaveAttribute('data-locked');
  });
  it('the message box takes the same reading width as the conversation, in Auto and in Wide', () => {
    usePrefs.getState().update({ chatWidth: 'auto' });
    const a = renderWithIdx(<Composer />, { client: createFakeHost({}), state: { ...base, activeSessionByProject: { p1: null } } as never });
    expect(screen.getByRole('form', { name: 'Composer' }).parentElement).toHaveClass('max-w-chat-auto');
    a.unmount();
    usePrefs.getState().update({ chatWidth: 'wide' });
    renderWithIdx(<Composer />, { client: createFakeHost({}), state: { ...base, activeSessionByProject: { p1: null } } as never });
    // ticket 1259: every width uses the one class; the chat column's variables make Wide wide (responsive.test, readingWidth.test).
    expect(screen.getByRole('form', { name: 'Composer' }).parentElement).toHaveClass('max-w-chat-auto');
    usePrefs.getState().update({ chatWidth: 'auto' });
  });
  it('an empty box shows a Send that looks disabled: a quiet fill, never the ink button (ticket 1175)', () => {
    renderWithIdx(<Composer />, { client: createFakeHost({}), state: { ...base, activeSessionByProject: { p1: null } } as never });
    const send = screen.getByTestId('composer-send');
    expect(send).toBeDisabled();
    expect(send).toHaveAttribute('data-send');
    expect(send.className).not.toMatch(/bg-primary/);
    expect(send.className).not.toMatch(/disabled:bg-primary!/);
  });
});
