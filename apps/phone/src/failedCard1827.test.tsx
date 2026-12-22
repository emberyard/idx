import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Project, Session } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { NeedsCard } from './parts/NeedsCard';
import { NO_SAFETY, usePhone } from './store';

afterEach(() => { cleanup(); usePhone.setState({ conn: 'connecting', attention: [], sessions: {}, projects: [], waiting: {} }); });
const project = { id: 'p1', name: 'idx', path: '/w', kind: 'folder' } as unknown as Project;
const session = { id: 's1', projectId: 'p1', profileId: 'a', kind: 'claude', title: 'Chat', status: 'error', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false } as Session;
const item = { sessionId: 's1', projectId: 'p1', kind: 'error', since: 1, summary: 'Failed' };
const row = { session, project, item } as never;

describe('W-10 failed chat card', () => {
  it('Dismiss clears the item with attention.dismiss; Retry sends the last message again', async () => {
    const call = vi.fn(async (m: string) => (m === 'session.messages' ? { messages: [{ id: 'm1', role: 'user', ts: 1, parts: [{ type: 'text', text: 'fix it' }] }] } : {}));
    usePhone.setState({ conn: 'online', attention: [item] as never, safety: NO_SAFETY });
    render(<ConnContext.Provider value={{ call } as unknown as Connection}><NeedsCard row={row} now={Date.now()} /></ConnContext.Provider>);
    await act(async () => { fireEvent.click(screen.getByTestId('failed-retry')); });
    expect(call).toHaveBeenCalledWith('session.send', { id: 's1', input: { text: 'fix it', clientId: expect.any(String) } });
    await act(async () => { fireEvent.click(screen.getByTestId('failed-dismiss')); });
    expect(call).toHaveBeenCalledWith('attention.dismiss', { sessionId: 's1' });
    expect(usePhone.getState().attention).toHaveLength(0);
  });
  it('says so when Retry cannot reach the Mac', async () => {
    const call = vi.fn(async () => { throw new Error('x'); });
    usePhone.setState({ conn: 'online', attention: [item] as never });
    render(<ConnContext.Provider value={{ call } as unknown as Connection}><NeedsCard row={row} now={Date.now()} /></ConnContext.Provider>);
    await act(async () => { fireEvent.click(screen.getByTestId('failed-retry')); });
    expect(screen.getByTestId('failed-note')).toBeTruthy();
  });
});
