import { COMPOSER, PROJECTS_PAGE } from '#config';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';

const projects = {
  p1: makeProject({ id: 'p1', name: 'Outreach console', kind: 'repo', path: '/work/outreach' }),
  p2: makeProject({ id: 'p2', name: 'Stenograph', kind: 'repo', path: '/work/steno' }),
};
const draft = (over: Record<string, unknown> = {}) => ({
  activeProjectId: 'p1', projects, windowProjectIds: ['p1', 'p2'], homeIn: 'p1', activeSessionByProject: { p1: null }, profiles: [makeProfile()],
  projectCards: { p1: { git: true, branch: 'main' } }, ...over,
}) as never;
const strip = () => screen.getByRole('group', { name: COMPOSER.strip.label });

describe('design v5: the context strip attached above the message box', () => {
  it('sits directly above the box, narrower than it, with the project, where it runs and the branch', () => {
    renderWithIdx(<Composer />, { client: createFakeHost({}), state: draft() });
    const el = strip();
    expect(el.nextElementSibling).toBe(document.querySelector('.composer-surface'));
    expect(el.className).toContain('mx-5.5'); // 22 px in from the box on each side
    expect(within(el).getByRole('button', { name: /Outreach console/ })).toHaveTextContent('Outreach console');
    expect(within(el).getByRole('button', { name: new RegExp(COMPOSER.strip.thisMac) })).toBeInTheDocument();
    expect(within(el).getByRole('button', { name: /main/ })).toHaveTextContent('main');
    // The row under the box no longer carries "project · branch".
    expect(within(screen.getByRole('group', { name: 'Message options' })).queryByText(/Outreach console/)).toBeNull();
  });

  it('the project item opens the project chooser, and choosing another project moves the new chat there', async () => {
    const { user, store } = renderWithIdx(<Composer />, { client: createFakeHost({}), state: draft() });
    await user.click(within(strip()).getByRole('button', { name: new RegExp(PROJECTS_PAGE.inAria) }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Stenograph' }));
    expect(store.getState().activeProjectId).toBe('p2');
  });

  it('the where item opens its menu (runs on this Mac); the branch item opens the branch menu (copy the name)', async () => {
    const { user } = renderWithIdx(<Composer />, { client: createFakeHost({}), state: draft() });
    await user.click(within(strip()).getByRole('button', { name: new RegExp(COMPOSER.strip.thisMac) }));
    expect(await screen.findByText(COMPOSER.strip.runsHere)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(within(strip()).getByRole('button', { name: new RegExp(`${COMPOSER.strip.branch}: main`) }));
    expect(await screen.findByRole('menuitem', { name: new RegExp(COMPOSER.copyBranch) })).toBeInTheDocument();
  });

  it('with no project it says No project (and opens the chooser) and This Mac; there is no branch', async () => {
    const { user } = renderWithIdx(<Composer />, { client: createFakeHost({}), state: draft({ activeProjectId: null, homeIn: null, projectCards: {} }) });
    const el = strip();
    expect(within(el).getByRole('button', { name: new RegExp(PROJECTS_PAGE.inAria) })).toHaveTextContent(PROJECTS_PAGE.noProject);
    expect(within(el).getByRole('button', { name: new RegExp(COMPOSER.strip.thisMac) })).toBeInTheDocument();
    expect(el.querySelector('[data-strip="branch"]')).toBeNull();
    await user.click(within(el).getByRole('button', { name: new RegExp(PROJECTS_PAGE.inAria) }));
    expect(await screen.findByRole('menuitemcheckbox', { name: PROJECTS_PAGE.noProject })).toBeInTheDocument();
  });

  it('a started chat shows its project, where it runs and its branch; the branch menu copies the name', async () => {
    const client = createFakeHost({ 'branch.badges': () => ({ badges: [{ sessionId: 's1', branch: 'feat/upload-retry', worktree: false, dirty: false, ahead: null, behind: null, copy: false }] }) } as never);
    const { user } = renderWithIdx(<Composer />, { client, state: draft({ activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } }) });
    const branch = await within(strip()).findByRole('button', { name: new RegExp(COMPOSER.branchOnly('feat/upload-retry')) });
    await user.click(branch);
    expect(await screen.findByRole('menuitem', { name: new RegExp(COMPOSER.copyBranch) })).toBeInTheDocument();
    expect(within(strip()).getByRole('button', { name: /Outreach console/ })).toBeInTheDocument();
  });

  it('an app-made copy shows "Own working copy" and no raw id chip; the id is only in the menu', async () => {
    const raw = 'idx/e7d3a1b2c3d40cb8';
    const client = createFakeHost({ 'branch.badges': () => ({ badges: [{ sessionId: 's1', branch: raw, worktree: true, dirty: false, ahead: null, behind: null, copy: true }] }) } as never);
    const { user } = renderWithIdx(<Composer />, { client, state: draft({ activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } }) });
    const where = await within(strip()).findByRole('button', { name: new RegExp(COMPOSER.ownCopy) });
    expect(strip().querySelector('[data-strip="branch"]')).toBeNull();
    expect(strip().textContent).not.toMatch(/e7d3/);
    await user.click(where);
    expect(await screen.findByRole('menuitem', { name: new RegExp(COMPOSER.copyBranch) })).toBeInTheDocument();
  });
});
