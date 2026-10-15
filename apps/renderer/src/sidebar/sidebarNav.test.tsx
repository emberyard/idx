import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Sidebar } from './Sidebar';

const now = Date.now();
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const projects = {
  p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', lastOpenedAt: 30 }),
  p2: makeProject({ id: 'p2', name: 'website', kind: 'repo', path: '/code/website', lastOpenedAt: 20 }),
  p3: makeProject({ id: 'p3', name: 'notes', kind: 'repo', path: '/code/notes', lastOpenedAt: 10 }),
};
const sessions = {
  a: makeSession({ id: 'a', projectId: 'p1', title: 'Fix login', lastEventAt: now - 1000 }),
  b: makeSession({ id: 'b', projectId: 'p1', title: 'Pinned chat', pinned: true, lastEventAt: now - 9000 }),
  c: makeSession({ id: 'c', projectId: 'p2', title: 'Hero copy', lastEventAt: now - 5000, status: 'needs_you' }),
};
const state = { ...ready, projects, sessions, activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'], activeSessionByProject: { p1: 'a' } };

describe('IDX-295 sidebar sections', () => {
  it('no Needs you section while nothing waits', () => {
    renderWithIdx(<Sidebar />, { state });
    expect(screen.queryByRole('region', { name: 'Needs you' })).toBeNull();
  });

  it('Needs you (any project) comes first, then This project, then Other projects, then Quick chats', () => {
    renderWithIdx(<Sidebar />, { state: { ...state, attention: [makeAttention({ sessionId: 'c', projectId: 'p2', kind: 'permission', since: now })] } });
    const names = [...document.querySelectorAll('[data-sidebar-section], section[aria-label="Quick chats"]')].map((e) => e.getAttribute('data-sidebar-section') ?? 'quick');
    expect(names).toEqual(['needs-you', 'this-project', 'other-projects', 'quick']);
    expect(within(screen.getByRole('region', { name: 'Needs you' })).getByText(/Hero copy/)).toBeInTheDocument();
  });

  it('This project shows the project in front with pinned chats first and New chat; it is not repeated in Other projects', () => {
    renderWithIdx(<Sidebar />, { state });
    const mine = screen.getByRole('region', { name: 'This project' });
    expect(within(mine).getByText('idx')).toBeInTheDocument();
    const chats = [...mine.querySelectorAll('[data-chat-row]')].map((e) => e.getAttribute('data-chat-row'));
    expect(chats).toEqual(['b', 'a']);
    expect(within(mine).getByRole('button', { name: 'New chat in idx' })).toBeInTheDocument();
    const other = screen.getByRole('region', { name: 'Other projects' });
    expect([...other.querySelectorAll('[data-project-row]')].map((e) => e.getAttribute('data-project-row')).sort()).toEqual(['p2']); // notes has had no activity for a week: one All projects… away
    expect(other.querySelector('[data-project-row="p1"]')).toBeNull();
  });

  it('Other projects are closed lines with a status dot, the waiting count and the time; no chats listed under them', () => {
    renderWithIdx(<Sidebar />, { state });
    const row = document.querySelector('[data-project-row="p2"]')!;
    expect(row).not.toHaveAttribute('data-expanded');
    expect(within(row as HTMLElement).getByRole('img', { name: 'Needs you' })).toBeInTheDocument();
    expect(within(row as HTMLElement).getByLabelText('1 waiting on you')).toBeInTheDocument();
    expect(within(row as HTMLElement).queryByText('Hero copy')).toBeNull();
  });

  it('with no project in front (Home) there is no This project and the list is called Projects', () => {
    renderWithIdx(<Sidebar />, { state: { ...state, activeProjectId: null } });
    expect(screen.queryByRole('region', { name: 'This project' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Projects' })).toBeInTheDocument();
  });

  it('a project window has This project (its chats) and Needs you, and no Other projects', () => {
    renderWithIdx(<Sidebar />, { state: { ...state, dedicatedProjectId: 'p1', windowProjectIds: ['p1'], attention: [makeAttention({ sessionId: 'c', projectId: 'p2', kind: 'question', since: now })] } });
    expect(screen.getByRole('region', { name: 'This project' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Needs you' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Other projects' })).toBeNull();
  });

  it('Other projects collapses to its header and opens again', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state });
    const head = screen.getByRole('button', { name: /Other projects/ });
    expect(head).toHaveAttribute('aria-expanded', 'true');
    await user.click(head);
    expect(head).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelector('[data-project-row]')).toBeNull();
  });
});
