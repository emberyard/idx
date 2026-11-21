import { describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { agentReadsImages, ATTACH, resizeFor, useAttachments, type Picked } from '../src/chat/attach';
import { AttachSheet, AttachStrip } from '../src/chat/AttachParts';
import { PictureCtx, ThreadPicture } from '../src/chat/ThreadPicture';

const pic = (n: number): Picked => ({ uri: `file:///p${n}.jpg`, width: 4000, height: 3000 });
const prepare = async (p: Picked) => ({ uri: p.uri, bytes: new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]) });
const okCall = () => jest.fn(async (_m: 'phone.attachment.put', p: { part: number; parts: number }) => (p.part === p.parts - 1 ? { id: `id${Math.random()}`, type: 'image/jpeg' as const, bytes: 6 } : { received: p.part + 1 })) as never;

describe('attach logic', () => {
  it('shrinks to 2048 on the longest side and leaves a picture that already fits', () => {
    expect(ATTACH.longEdge).toBe(2048);
    expect(ATTACH.quality).toBe(0.8);
    expect(resizeFor(4000, 3000)).toEqual({ width: 2048 });
    expect(resizeFor(3000, 4000)).toEqual({ height: 2048 });
    expect(resizeFor(2048, 1000)).toBeNull();
    expect(resizeFor(0, 0)).toBeNull();
  });
  it('the host limit is the phone limit: six pictures per message', () => {
    expect(ATTACH.max).toBe(PHONE_REMOTE.attachments.maxPerMessage);
  });
  it('terminal agents cannot read pictures; chat agents can', () => {
    for (const k of ['dsh', 'shell', 'terminal', 'antigravity']) expect(agentReadsImages(k)).toBe(false);
    for (const k of ['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', undefined]) expect(agentReadsImages(k)).toBe(true);
  });

  it('puts each picture on the Mac and keeps its id; remove and clear drop them', async () => {
    const call = okCall();
    const { result } = await renderHook(() => useAttachments({ call, sessionId: 's', prepare }));
    await act(async () => { await result.current.add([pic(1), pic(2)]); });
    expect(result.current.items.map((i) => i.status)).toEqual(['ready', 'ready']);
    expect(result.current.ids).toHaveLength(2);
    await act(async () => { result.current.remove(result.current.items[0]!.key); });
    expect(result.current.items).toHaveLength(1);
    await act(async () => { result.current.clear(); });
    expect(result.current.items).toHaveLength(0);
  });

  it('never holds more than six pictures and says so', async () => {
    const { result } = await renderHook(() => useAttachments({ call: okCall(), sessionId: 's', prepare }));
    await act(async () => { await result.current.add(Array.from({ length: 8 }, (_, i) => pic(i))); });
    expect(result.current.items).toHaveLength(ATTACH.max);
    expect(result.current.notice).toBe(ATTACH.copy.tooMany(ATTACH.max));
    await act(async () => { await result.current.add([pic(9)]); });
    expect(result.current.items).toHaveLength(ATTACH.max);
  });

  it("shows the Mac's own words when it refuses a picture, and sends nothing for it", async () => {
    const call = jest.fn(async () => { throw new RpcError(RpcErrorCode.InvalidParams, 'That is not a picture IDX can use. Send a JPEG, PNG, HEIC or WebP photo.'); }) as never;
    const { result } = await renderHook(() => useAttachments({ call, sessionId: 's', prepare }));
    await act(async () => { await result.current.add([pic(1)]); });
    expect(result.current.items[0]).toMatchObject({ status: 'error', error: 'That is not a picture IDX can use. Send a JPEG, PNG, HEIC or WebP photo.' });
    expect(result.current.ids).toHaveLength(0);
    expect(result.current.failed).toContain('not a picture');
  });

  it('a failed shrink is an error on that picture, not a crash', async () => {
    const { result } = await renderHook(() => useAttachments({ call: okCall(), sessionId: 's', prepare: async () => { throw new Error('boom'); } }));
    await act(async () => { await result.current.add([pic(1)]); });
    expect(result.current.items[0]!.status).toBe('error');
  });
});

describe('attach parts', () => {
  it('thumbnails are removable and a failed one shows the error', async () => {
    const onRemove = jest.fn();
    await render(<AttachStrip items={[{ key: 'a', uri: 'file:///a.jpg', status: 'ready', id: '1' }, { key: 'b', uri: 'file:///b.jpg', status: 'error', error: 'Too big.' }]} notice={null} onRemove={onRemove} />);
    expect(screen.getByTestId('attach-thumb-0')).toBeTruthy();
    expect(screen.getByTestId('attach-thumb-1')).toBeTruthy();
    expect(screen.getByTestId('attach-error')).toHaveTextContent('Too big.');
    await fireEvent.press(screen.getByTestId('attach-remove-1'));
    expect(onRemove).toHaveBeenCalledWith('b');
  });
  it('the + sheet lists Photo library, Take photo and the chat options', async () => {
    const calls: string[] = [];
    await render(<AttachSheet visible onClose={() => undefined} reads atMax={false} onLibrary={() => calls.push('lib')} onCamera={() => calls.push('cam')} onOptions={() => calls.push('opt')} />);
    for (const id of ['attach-library', 'attach-camera', 'attach-options']) expect(screen.getByTestId(id)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('attach-options'));
    expect(calls).toContain('opt');
  });
  it('an agent that cannot read images dims both photo rows and says why; the options stay', async () => {
    await render(<AttachSheet visible onClose={() => undefined} reads={false} atMax={false} onLibrary={() => undefined} onCamera={() => undefined} onOptions={() => undefined} />);
    for (const id of ['attach-library', 'attach-camera']) {
      expect(screen.getByTestId(id).props.accessibilityState).toMatchObject({ disabled: true });
      expect(screen.getByTestId(id)).toHaveTextContent(new RegExp(ATTACH.copy.noImages));
    }
    expect(screen.getByTestId('attach-options').props.accessibilityState).toMatchObject({ disabled: false });
  });
});

describe('pictures in the thread', () => {
  it('asks the Mac for the preview by message and position, then shows it', async () => {
    const call = jest.fn(async (_p: { id: string; messageId: string; index: number }) => ({ mime: 'image/jpeg' as const, data: 'QUJD' }));
    await render(<PictureCtx.Provider value={{ sessionId: 's', call }}><ThreadPicture messageId="m1" index={1} name="a.png" /></PictureCtx.Provider>);
    await waitFor(() => expect(call).toHaveBeenCalledWith({ id: 's', messageId: 'm1', index: 1 }));
    expect(screen.getByTestId('thread-picture-m1-1')).toBeTruthy();
  });
  it('a Mac that cannot serve previews keeps the old one-line note', async () => {
    const call = jest.fn(async () => { throw new Error('nope'); });
    await render(<PictureCtx.Provider value={{ sessionId: 's2', call }}><ThreadPicture messageId="m9" index={0} name="chart.png" /></PictureCtx.Provider>);
    await waitFor(() => expect(screen.getByTestId('picture-note-m9-0')).toHaveTextContent(/chart.png/));
  });
});
