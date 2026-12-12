import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { COMPOSER, PROJECTS_PAGE } from '#config';
import { CHAT_SURFACE, branchChipText } from '@idx/protocol/config-chatstd';
import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { ToastViewport } from '../ui';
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

  it('ticket 1707: a started chat whose project the header names keeps the strip (it carries the chat\'s figures), the box keeps its place', async () => {
    const client = createFakeHost({ 'branch.badges': () => ({ badges: [{ sessionId: 's1', branch: 'feat/upload-retry', worktree: false, dirty: false, ahead: null, behind: null, copy: false }] }) } as never);
    renderWithIdx(<Composer />, { client, state: draft({ sidebarOpen: true, view: 'chat', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } }) });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'branch.badges')).toBe(true));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.getByRole('group', { name: COMPOSER.strip.label })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: COMPOSER_PICKERS.figures.label })).toBeInTheDocument();
    expect(document.querySelector('.composer-surface')).not.toBeNull();
  });

  it('with the sidebar hidden the header names no project, so a started chat shows its project, where it runs and its branch; the branch menu copies the name', async () => {
    const client = createFakeHost({ 'branch.badges': () => ({ badges: [{ sessionId: 's1', branch: 'feat/upload-retry', worktree: false, dirty: false, ahead: null, behind: null, copy: false }] }) } as never);
    const { user } = renderWithIdx(<Composer />, { client, state: draft({ sidebarOpen: false, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } }) });
    const branch = await within(strip()).findByRole('button', { name: new RegExp(COMPOSER.branchOnly('feat/upload-retry')) });
    await user.click(branch);
    expect(await screen.findByRole('menuitem', { name: new RegExp(COMPOSER.copyBranch) })).toBeInTheDocument();
    expect(within(strip()).getByRole('button', { name: /Outreach console/ })).toBeInTheDocument();
  });

  it('a started chat in the project folder shows the tick unticked, and offers no way to move it', async () => {
    const client = createFakeHost({ 'branch.badges': () => ({ badges: [{ sessionId: 's1', branch: 'main', worktree: false, dirty: false, ahead: null, behind: null, copy: false }] }) } as never);
    const { user } = renderWithIdx(<Composer />, { client, state: draft({ sidebarOpen: false, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } }) });
    await user.click(await within(strip()).findByRole('button', { name: new RegExp(COMPOSER.branchOnly('main')) }));
    const tick = await screen.findByRole('menuitemcheckbox', { name: CHAT_SURFACE.copy.tick });
    expect(tick).toHaveAttribute('aria-checked', 'false');
    expect(tick).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('menuitem', { name: CHAT_SURFACE.copy.bring })).toBeNull();
  });

  it('a copy keeps the strip even where the header names the project (Bring in lives there), with the project branch on the chip and no raw id', async () => {
    const raw = 'idx/e7d3a1b2c3d40cb8';
    const client = createFakeHost({
      'branch.badges': () => ({ badges: [{ sessionId: 's1', branch: raw, worktree: true, dirty: false, ahead: null, behind: null, copy: true }] }),
      'worktree.bringIn': () => ({ ok: true, branch: raw, files: ['a.ts'], alreadyIn: false, copyRemoved: true, message: `Brought ${raw}` }),
    } as never);
    const { user } = renderWithIdx(<><Composer /><ToastViewport /></>, { client, state: draft({ sidebarOpen: true, view: 'chat', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } }) });
    await screen.findByRole('group', { name: COMPOSER.strip.label });
    const branch = await within(strip()).findByRole('button', { name: new RegExp(branchChipText('main', true).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) });
    expect(within(strip()).getByRole('button', { name: new RegExp(COMPOSER.strip.thisMac) })).toBeInTheDocument();
    expect(strip().textContent).not.toMatch(/e7d3/);
    await user.click(branch);
    const tick = await screen.findByRole('menuitemcheckbox', { name: CHAT_SURFACE.copy.tick });
    expect(tick).toHaveAttribute('aria-checked', 'true');
    expect(tick).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText(CHAT_SURFACE.copy.hint)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/e7d3/);
    await user.click(screen.getByRole('menuitem', { name: CHAT_SURFACE.copy.bring }));
    expect(client.calls.find((c) => c.method === 'worktree.bringIn')?.params).toEqual({ id: 's1' });
    expect(await screen.findByText(CHAT_SURFACE.copy.brought(1))).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/e7d3/);
  });

  it('a new chat defaults to the project folder, and ticking the branch menu marks the chip', async () => {
    const client = createFakeHost({
      'worktree.choiceGet': () => ({ mode: 'folder' as const }),
      'worktree.choiceSet': (p: { mode: 'copy' | 'folder' }) => ({ mode: p.mode }),
    });
    const { user } = renderWithIdx(<Composer />, { client, state: draft() });
    const branch = within(strip()).getByRole('button', { name: new RegExp(`${COMPOSER.strip.branch}: main`) });
    expect(branch).toHaveTextContent('main');
    expect(branch).not.toHaveTextContent(CHAT_SURFACE.copy.suffix);
    await user.click(branch);
    const tick = await screen.findByRole('menuitemcheckbox', { name: CHAT_SURFACE.copy.tick });
    expect(tick).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText(CHAT_SURFACE.copy.hint)).toBeInTheDocument();
    await user.click(tick);
    expect(within(strip()).getByRole('button', { name: new RegExp(branchChipText('main', true).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })).toBeInTheDocument();
    expect(client.calls).toContainEqual({ method: 'worktree.choiceSet', params: { projectId: 'p1', mode: 'copy' } });
  });
});
