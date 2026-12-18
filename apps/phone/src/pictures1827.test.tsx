import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { MessageView } from './parts/Message';

afterEach(cleanup);
const msg = (role: 'user' | 'assistant', parts: unknown[]) => ({ id: 'm1', sessionId: 's1', role, parts, ts: 1 }) as unknown as Message;
const wrap = (call: unknown, ui: React.ReactNode) => <ConnContext.Provider value={{ call } as unknown as Connection}>{ui}</ConnContext.Provider>;

describe('W-02 pictures in the thread', () => {
  it('a picture-only user message shows a thumbnail from session.image', async () => {
    const call = vi.fn(async () => ({ mime: 'image/jpeg', data: 'QUJD' }));
    render(wrap(call, <MessageView m={msg('user', [{ type: 'image', path: '/a.png' }])} results={new Map()} sessionId="s1" />));
    const img = await screen.findByTestId('picture');
    expect(img.getAttribute('src')).toBe('data:image/jpeg;base64,QUJD');
    expect(call).toHaveBeenCalledWith('session.image', { id: 's1', messageId: 'm1', index: 0 });
  });
  it('a Mac that cannot serve it leaves a quiet line, not a crash', async () => {
    const call = vi.fn(async () => { throw new Error('nope'); });
    render(wrap(call, <MessageView m={msg('user', [{ type: 'text', text: 'look' }, { type: 'image', path: '/a.png' }])} results={new Map()} sessionId="s1" />));
    await waitFor(() => expect(screen.getByTestId('picture-missing')).toBeTruthy());
  });
});
