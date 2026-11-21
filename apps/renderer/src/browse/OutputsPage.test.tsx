import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { OutputFile } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { OutputsPage } from './OutputsPage';

const projectId = '11111111-1111-4111-8111-111111111111';
const files: OutputFile[] = [
  { id: 'a', sessionId: 's1', projectId, chatTitle: 'Notes', name: 'report.md', kind: 'markdown', bytes: 20, createdAt: 2, sourceGone: false },
  { id: 'b', sessionId: 's2', projectId, chatTitle: 'Shots', name: 'shot.png', kind: 'image', bytes: 20, createdAt: 1, sourceGone: false },
];

const here = {
  view: 'outputs' as const,
  activeProjectId: projectId,
  windowProjectIds: [projectId],
  projects: { [projectId]: makeProject({ id: projectId, name: 'Demo' }) },
  profiles: [makeProfile()],
  sessions: { sold: makeSession({ id: 'sold', projectId }) },
  activeSessionByProject: { [projectId]: 'sold' },
};

describe('Outputs page', () => {
  it('says when a project has no files from chats yet', async () => {
    renderWithIdx(<OutputsPage />, { state: here });
    expect(await screen.findByText('No files from chats yet.')).toBeInTheDocument();
  });

  it('groups by chat and by type, previews markdown, and continues in a new chat', async () => {
    const client = createFakeHost({
      'output.list': () => files,
      'output.preview': () => ({ id: 'a', kind: 'markdown', name: 'report.md', sourceGone: true, text: '# Hello\n\nheliofolio' }),
      'output.continue': () => ({ projectId, text: 'Continue from this file: report.md\n\nheliofolio', name: 'report.md' }),
    });
    const { user, store } = renderWithIdx(<OutputsPage />, { state: here, client });
    expect(await screen.findByText('Notes')).toBeInTheDocument();
    expect(screen.getByText('Shots')).toBeInTheDocument();
    await user.click(screen.getByTestId('outputs-by-type'));
    expect(screen.getByRole('heading', { name: 'Markdown' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pictures' })).toBeInTheDocument();
    expect(await screen.findByText(/heliofolio/)).toBeInTheDocument();
    expect(screen.getByText('The original is gone. This is the copy kept by the app.')).toBeInTheDocument();
    await user.click(screen.getByTestId('outputs-continue'));
    await waitFor(() => expect(store.getState().composerInsert?.text).toContain('report.md'));
    expect(store.getState().view).toBe('chat');
    expect(store.getState().activeSessionByProject[projectId]).toBeNull();
  });

  it('says when the list did not load and tries again', async () => {
    let fail = true;
    const client = createFakeHost({
      'output.list': () => { if (fail) throw new Error('down'); return []; },
    });
    const { user } = renderWithIdx(<OutputsPage />, { state: here, client });
    expect(await screen.findByText('Outputs did not load.')).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No files from chats yet.')).toBeInTheDocument();
  });
});
