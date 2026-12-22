import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ChatBrowserList } from './Browser';

const projects = { p1: makeProject({ id: 'p1', name: 'shop', kind: 'repo' }), p2: makeProject({ id: 'p2', name: 'website', kind: 'repo' }) };
const chat = (id: string, projectId: string) => makeSession({ id, projectId, title: 'Review the checkout flow', titleSource: 'user' });
const sessions = { a: chat('a', 'p1'), b: chat('b', 'p2') };

describe('ticket 1871: the every-project chat list names each project', () => {
  it('shows the project on every row, so same-named chats differ', () => {
    renderWithIdx(<ChatBrowserList projectId={null} everywhere />, { state: { projects, sessions } });
    expect(screen.getAllByTestId('all-chats-project').map((e) => e.textContent).sort()).toEqual(['shop', 'website']);
  });
  it('a single project\'s list leaves it out', () => {
    renderWithIdx(<ChatBrowserList projectId="p1" />, { state: { projects, sessions } });
    expect(screen.queryByTestId('all-chats-project')).toBeNull();
  });
});
