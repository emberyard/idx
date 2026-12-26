import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { renderHook, act } from '@testing-library/react';
import type { Project, Session } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { ChatScreen } from './screens/Chat';
import { NO_SAFETY, usePhone } from './store';
import { shrinkTo, usePhotos } from './attach';

afterEach(cleanup);
const file = (n = 4) => new Blob([new Uint8Array(n)], { type: 'image/png' });
const prepare = async (b: Blob) => ({ bytes: new Uint8Array(await b.arrayBuffer()), url: 'blob:x' });

describe('W-02 attach a photo (phone web)', () => {
  it('shrinkTo only shrinks a picture longer than the edge, keeping the shape', () => {
    expect(shrinkTo(1000, 500)).toBeNull();
    expect(shrinkTo(4096, 2048)).toEqual({ w: 2048, h: 1024 });
    expect(shrinkTo(0, 10)).toBeNull();
  });
  it('a picked file is put on the Mac and its id is kept for Send', async () => {
    const call = vi.fn(async () => ({ id: 'att1', type: 'image/png', bytes: 4 }));
    const { result } = renderHook(() => usePhotos({ call: call as never, sessionId: 's1', prepare }));
    await act(async () => { await result.current.add([file()]); });
    expect(call).toHaveBeenCalledWith('phone.attachment.put', expect.objectContaining({ sessionId: 's1', part: 0, parts: 1 }));
    expect(result.current.ids).toEqual(['att1']);
    expect(result.current.items[0]?.url).toBe('blob:x');
    act(() => result.current.remove(result.current.items[0]!.key));
    expect(result.current.items).toHaveLength(0);
  });
  it('the Mac refusing says why and sends nothing', async () => {
    const call = vi.fn(async () => { throw new Error('nope'); });
    const { result } = renderHook(() => usePhotos({ call: call as never, sessionId: 's1', prepare }));
    await act(async () => { await result.current.add([file()]); });
    expect(result.current.ids).toEqual([]);
    expect(result.current.failed).toBeTruthy();
  });
  it('a message holds at most the configured number of pictures', async () => {
    const call = vi.fn(async () => ({ id: 'a', type: 'image/png', bytes: 4 }));
    const { result } = renderHook(() => usePhotos({ call: call as never, sessionId: 's1', prepare }));
    const max = PHONE_REMOTE.attachments.maxPerMessage;
    await act(async () => { await result.current.add(Array.from({ length: max + 2 }, () => file())); });
    expect(result.current.items).toHaveLength(max);
    expect(result.current.notice).toBe(PHONE_WEB.copy.composer.photoMax(max));
  });
  it('an empty or too big file is refused on the phone before any call', async () => {
    const call = vi.fn();
    const { result } = renderHook(() => usePhotos({ call: call as never, sessionId: 's1', prepare }));
    await act(async () => { await result.current.add([file(0)]); });
    expect(call).not.toHaveBeenCalled();
    expect(result.current.failed).toBeTruthy();
  });
});

describe('W-02 the chat screen', () => {
  const session = { id: 'k', projectId: 'p1', profileId: 'a', kind: 'claude', title: 'T', status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false } as Session;
  const project = { id: 'p1', name: 'idx', path: '/w', kind: 'folder' } as unknown as Project;
  it('Add > Photo opens the picker; a picked photo shows a thumbnail and goes with the message by id', async () => {
    const call = vi.fn(async (m: string) => (m === 'phone.attachment.put' ? { id: 'att9', type: 'image/png', bytes: 4 } : {}));
    usePhone.setState({ conn: 'online', projects: [project], sessions: { k: session }, attention: [], profiles: [], chats: { k: { messages: [], pending: [], streaming: {}, loaded: true } }, loadedAt: Date.now(), waiting: {} });
    render(<ConnContext.Provider value={{ call, retryNow: vi.fn() } as unknown as Connection}><ChatScreen id="k" /></ConnContext.Provider>);
    const input = screen.getByTestId('photo-input') as HTMLInputElement;
    const click = vi.spyOn(input, 'click');
    fireEvent.click(screen.getByTestId('composer-add'));
    fireEvent.click(screen.getByTestId('add-photo'));
    expect(click).toHaveBeenCalled();
    fireEvent.change(input, { target: { files: [new File([new Uint8Array(4)], 'a.png', { type: 'image/png' })] } });
    await waitFor(() => expect(screen.getByTestId('photo-chip').getAttribute('data-status')).toBe('ready'));
    fireEvent.change(screen.getByTestId('composer'), { target: { value: 'look' } });
    fireEvent.click(screen.getByTestId('send'));
    await waitFor(() => expect(call).toHaveBeenCalledWith('session.send', { id: 'k', input: { text: 'look', attachments: ['att9'], clientId: expect.any(String) } }));
    await waitFor(() => expect(screen.queryByTestId('photo-chip')).toBeNull());
  });
});
afterEach(() => { usePhone.setState({ conn: 'connecting', safety: NO_SAFETY, waiting: {}, chats: {} }); });
