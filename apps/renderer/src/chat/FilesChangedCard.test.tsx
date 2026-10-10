import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { FilesChangedCard } from './FilesChangedCard';

const project = makeProject({ id: 'p1', path: '/tmp/idx/chat-1' });
const state = { activeProjectId: 'p1', projects: { p1: project } };
const files = [
  { path: '/private/tmp/idx/chat-1/greet.js', add: 4, del: 0 },
  { path: '/private/tmp/idx/chat-1/docs/README.md', add: 1, del: 1 },
];

describe('FilesChangedCard', () => {
  it('shows paths relative to the project, never /private/tmp/…', () => {
    renderWithIdx(<FilesChangedCard sessionId="s1" messageId="a1" files={files} diffAvailable />, { state });
    expect(screen.getByText('greet.js')).toBeInTheDocument();
    expect(screen.getByText('docs/README.md')).toBeInTheDocument();
    expect(screen.queryByText(/private/)).toBeNull();
  });
  it('a row opens Diff on that turn, scrolled to that file', async () => {
    const { user, store } = renderWithIdx(<FilesChangedCard sessionId="s1" messageId="a1" files={files} diffAvailable />, { state });
    await user.click(screen.getByRole('button', { name: 'Open diff of docs/README.md' }));
    expect(store.getState().diffTarget).toEqual({ sessionId: 's1', messageId: 'a1', path: 'docs/README.md' });
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'diff' });
  });
  it('rows are plain text when the turn has no snapshots', () => {
    renderWithIdx(<FilesChangedCard sessionId="s1" messageId="a1" files={files} diffAvailable={false} />, { state });
    expect(screen.getByText('greet.js')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
