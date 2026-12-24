import { screen, waitFor, within } from '@testing-library/react';
import { PROJECT_CARDS } from '@idx/protocol/config-project-cards';
import { describe, expect, it } from 'vitest';
import type { ProjectCard } from '../host/rpc';
import { Sidebar } from '../sidebar/Sidebar';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { aboutLine, hoverText, metaLine, sinceLine, unsavedWhy } from './cards';
import { ProjectsPage } from './ProjectsPage';
import { tipOf } from '../test/tooltip';

const now = Date.now();
const DAY = 86_400_000;
const card = (over: Partial<ProjectCard> = {}): ProjectCard => ({
  projectId: 'p1', description: 'Idx: a cockpit for coding CLIs', descriptionSource: 'README.md', stack: ['TypeScript', 'React', 'Electron', 'pnpm', 'Docker'], monorepo: true, git: true,
  remote: 'emberyard/idx', branch: 'main', dirty: 0, unpushed: 0, chats: 3, lastActivityAt: now - 2 * DAY, lastActivitySource: 'commit', state: 'active', unsaved: false, unsavedReasons: [],
  suggestArchive: false, folderMissing: false, sampled: false, computedAt: now - 1000, ...over,
});

describe('card words (IDX-706)', () => {
  it('one line for what it is, never invented', () => {
    expect(aboutLine(card())).toBe('Idx: a cockpit for coding CLIs');
    expect(aboutLine(card({ description: null }))).toBe(PROJECT_CARDS.copy.noDescription);
    expect(aboutLine(card({ folderMissing: true }))).toBe(PROJECT_CARDS.copy.folderMissing);
    expect(aboutLine(card({ computedAt: null }))).toBe(PROJECT_CARDS.copy.reading);
    expect(aboutLine(undefined)).toBe(PROJECT_CARDS.copy.reading);
  });
  it('the second line: at most 4 stack items, monorepo, remote and branch; no git and no remote say so', () => {
    expect(metaLine(card())).toBe('TypeScript · React · Electron · pnpm · Monorepo · emberyard/idx · main');
    expect(metaLine(card({ git: false, remote: null, branch: null, stack: [], monorepo: false }))).toBe('No git');
    expect(metaLine(card({ remote: null, stack: ['Rust'], monorepo: false }))).toBe('Rust · No remote · main');
    expect(metaLine(card({ computedAt: null }))).toBe('');
  });
  it('unsaved reasons and the age line', () => {
    const c = card({ unsaved: true, unsavedReasons: ['dirty', 'unpushed', 'noRemote'], dirty: 1, unpushed: 2 });
    expect(unsavedWhy(c)).toEqual(['1 changed file not committed', '2 commits not pushed', 'no remote: this folder is the only copy']);
    expect(sinceLine(card(), now)).toBe('last activity 2d ago');
    expect(sinceLine(card({ lastActivityAt: null }), now)).toBe('no activity found');
    // under a minute is "just now", never "now ago"
    expect(sinceLine(card({ lastActivityAt: now - 10_000 }), now)).toBe(PROJECT_CARDS.copy.sinceJustNow);
  });
  it('hover text: what, stack, state and age, unsaved, source; empty until the folder was read', () => {
    const h = hoverText(card({ unsaved: true, unsavedReasons: ['dirty'], dirty: 2, sampled: true }), now).split('\n');
    expect(h[0]).toBe('Idx: a cockpit for coding CLIs');
    expect(h).toContain('Active: last activity 2d ago');
    expect(h).toContain('Unsaved work: 2 changed files not committed');
    expect(h).toContain(PROJECT_CARDS.copy.sampled);
    expect(h).toContain('from README.md');
    expect(hoverText(card({ computedAt: null }), now)).toBe('');
  });
});

const projects = {
  p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', lastOpenedAt: now - 1000 }),
  p2: makeProject({ id: 'p2', name: 'old-site', kind: 'repo', path: '/code/old-site', lastOpenedAt: now - 2000 }),
  p3: makeProject({ id: 'p3', name: 'old-work', kind: 'repo', path: '/code/old-work', lastOpenedAt: now - 3000 }),
  p4: makeProject({ id: 'p4', name: 'fresh', kind: 'repo', path: '/code/fresh', lastOpenedAt: now - 4000 }),
};
const cards = [
  card(),
  card({ projectId: 'p2', description: 'Old site', state: 'dormant', lastActivityAt: now - 200 * DAY, suggestArchive: true, stack: ['Static site'], monorepo: false, remote: 'a/old-site' }),
  card({ projectId: 'p3', description: null, state: 'dormant', lastActivityAt: now - 300 * DAY, unsaved: true, unsavedReasons: ['dirty'], dirty: 4, suggestArchive: false }),
  card({ projectId: 'p4', computedAt: null, description: null }),
];
const ready = { recentLoad: { status: 'ready' as const, error: null } };

describe('Projects page cards (IDX-706)', () => {
  it('shows what each project is, its state, unsaved work and a quiet Suggest archive only where it is safe', async () => {
    const client = createFakeHost({ 'project.cards': () => ({ cards, refreshing: 0 }) });
    renderWithIdx(<ProjectsPage />, { client, state: { ...ready, projects, sessions: { s: makeSession({ id: 's', projectId: 'p1' }) } } });
    const row = (id: string) => document.querySelector(`[data-projects-row="${id}"]`) as HTMLElement;
    // ticket 1259 round 2: what a project is is the row's hover text (and leads its page); the row's quiet line is path · branch.
    await waitFor(() => expect(row('p1').querySelector('[data-project-about]')?.getAttribute('aria-description')).toContain('Idx: a cockpit for coding CLIs'));
    expect(tipOf(row('p1').querySelector('[data-project-about]')!)).toContain('Idx: a cockpit for coding CLIs');
    expect(row('p1')).not.toHaveTextContent(/\bmain\b/); // ticket 1899: the usual branch is left unsaid
    expect(row('p1').querySelector('[data-project-state]')).toBeNull(); // IDX-1183 r2: only another state is written
    expect(row('p2').querySelector('[data-project-state]')).toHaveTextContent('Dormant');
    expect(within(row('p2')).getByRole('button', { name: 'Suggest archive: old-site' })).toBeInTheDocument();
    expect(within(row('p3')).queryByRole('button', { name: /Suggest archive/ })).toBeNull();
    expect(row('p3').querySelector('[data-project-unsaved]')).toHaveTextContent('Unsaved work');
    expect(row('p3').querySelector('[data-project-unsaved]')).toHaveAttribute('aria-description', '4 changed files not committed');
    expect(tipOf(row('p3').querySelector('[data-project-unsaved]')!)).toBe('4 changed files not committed');
    expect(row('p3')).not.toHaveTextContent(PROJECT_CARDS.copy.noDescription); // IDX-1183 r2: no filler line
    // N10-81-01: the host is done (refreshing 0) and never described p4: an empty cell, never a skeleton that stays forever.
    await waitFor(() => expect(row('p4').querySelector('[data-project-about="empty"]')).not.toBeNull());
    expect(row('p4').querySelector('[data-project-about="loading"]')).toBeNull();
    expect(row('p4').querySelector('[data-project-state]')).toBeNull(); // no state claim before the folder was read
  });

  it('Suggest archive is a plain click that archives in IDX only (project.archive, nothing else is asked of the host)', async () => {
    const client = createFakeHost({ 'project.cards': () => ({ cards, refreshing: 0 }), 'project.archive': ({ projectId }) => ({ ...projects.p2, id: projectId, archived: true } as never) });
    const { user } = renderWithIdx(<ProjectsPage />, { client, state: { ...ready, projects, sessions: {} } });
    await user.click(await screen.findByRole('button', { name: 'Suggest archive: old-site' }));
    await waitFor(() => expect(client.calls.some((c) => c.method === 'project.archive')).toBe(true));
    expect(client.calls.filter((c) => c.method === 'project.archive')).toEqual([{ method: 'project.archive', params: { projectId: 'p2' } }]);
  });

  it('asks again while the host is still reading, then stops', async () => {
    let n = 0;
    const client = createFakeHost({ 'project.cards': () => { n++; return n === 1 ? { cards: [card({ computedAt: null, description: null })], refreshing: 1 } : { cards: [card()], refreshing: 0 }; } });
    renderWithIdx(<ProjectsPage />, { client, state: { ...ready, projects: { p1: projects.p1 }, sessions: {} } });
    await waitFor(() => expect(document.querySelector('[data-projects-row="p1"] [data-project-about="loading"]')).not.toBeNull());
    await waitFor(() => expect(document.querySelector('[data-projects-row="p1"] [data-project-about]')?.getAttribute('aria-description')).toContain('Idx: a cockpit'), { timeout: PROJECT_CARDS.renderer.pollMs + 3000 });
    expect(tipOf(document.querySelector('[data-projects-row="p1"] [data-project-about]')!)).toContain('Idx: a cockpit');
    await new Promise((r) => setTimeout(r, 50));
    expect(n).toBe(2);
  });

  it('a sandbox the host never describes settles to an empty cell once the host stops reading (N10-81-01, D47)', async () => {
    let n = 0;
    const client = createFakeHost({ 'project.cards': () => { n++; return { cards: [card({ computedAt: null, description: null })], refreshing: n === 1 ? 1 : 0 }; } });
    renderWithIdx(<ProjectsPage />, { client, state: { ...ready, projects: { p1: projects.p1 }, sessions: {} } });
    await waitFor(() => expect(document.querySelector('[data-projects-row="p1"] [data-project-about="loading"]')).not.toBeNull());
    await waitFor(() => expect(document.querySelector('[data-projects-row="p1"] [data-project-about="empty"]')).not.toBeNull(), { timeout: PROJECT_CARDS.renderer.pollMs + 3000 });
    expect(document.querySelector('[data-projects-row="p1"]')).not.toHaveTextContent('Reading');
  });

  it('a host that cannot answer leaves the page working without cards', async () => {
    const client = createFakeHost({ 'project.cards': () => { throw new Error('down'); } });
    renderWithIdx(<ProjectsPage />, { client, state: { ...ready, projects: { p1: projects.p1 }, sessions: {} } });
    expect((await screen.findAllByText('idx')).length).toBeGreaterThan(0);
    expect(document.querySelector('[data-projects-row="p1"] [data-project-about="empty"]')).not.toBeNull();
    expect(document.querySelector('[data-projects-row="p1"]')).not.toHaveTextContent('Reading');
  });
});

describe('Sidebar project hover (IDX-706)', () => {
  it('the project line carries the card as its hover text, and nothing before the folder was read', async () => {
    const client = createFakeHost({ 'project.cards': () => ({ cards: [card(), card({ projectId: 'p2', computedAt: null })], refreshing: 0 }) });
    renderWithIdx(<Sidebar />, { client, state: { ...ready, projects: { p1: projects.p1, p2: projects.p2 }, sessions: {}, activeProjectId: null, windowProjectIds: ['p1', 'p2'] } });
    const p1 = () => document.querySelector('[data-project-row="p1"] [data-project-open]') as HTMLElement;
    await waitFor(() => expect(p1().getAttribute('aria-description')).toContain('Idx: a cockpit for coding CLIs'));
    expect(p1().getAttribute('aria-description')).toContain('Active: last activity 2d ago');
    expect(p1().getAttribute('aria-description')?.startsWith('idx: click to show or hide its chats, drag to reorder')).toBe(true);
    expect((document.querySelector('[data-project-row="p2"] [data-project-open]') as HTMLElement).getAttribute('aria-description')).toBe('old-site: click to show or hide its chats, drag to reorder');
  });
});
