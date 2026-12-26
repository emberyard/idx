import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import type { Session } from '@idx/protocol/schemas';
import { NewChatScreen } from '../src/screens/NewChat';
import { ATTACH, pickers, useHeldPictures, type Picked } from '../src/chat/attach';
import { useApp } from '../src/store';
import { dropMac, liveMac } from './liveMac';

/** IDX-1528: the "+" on New chat did nothing (its handler was a no-op). Pictures are held on the phone and go to the Mac with the first message. */
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: { manipulate: () => ({ resize: () => ({}), renderAsync: async () => ({ saveAsync: async () => ({ uri: 'file:///small.jpg' }) }) }) },
}));
jest.mock('expo-file-system', () => ({
  File: class { uri = 'file:///kept.jpg'; exists = true; parentDirectory = { create() {} }; copySync() {} delete() {} async bytes() { return new Uint8Array([0xff, 0xd8, 0xff, 1]); } },
  Directory: class { exists = false; create() {} list() { return []; } },
  Paths: { cache: {}, document: {} },
}));
jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///a.jpg', width: 10, height: 10 }] })),
  launchCameraAsync: jest.fn(async () => ({ canceled: true })),
}));
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const session = (id: string): Session =>
  ({ id, projectId: 'p', kind: 'claude', title: 'Chat', status: 'idle', archived: false, lastEventAt: 1, model: 'opus', permissionMode: 'ask' } as unknown as Session);
const pic: Picked = { uri: 'file:///p1.jpg', width: 1000, height: 800 };

afterEach(() => { cleanup(); dropMac(); });

describe('IDX-1528 New chat pictures', () => {
  const setup = (putFails: { n: number }) => {
    const calls: Array<{ m: string; p: any }> = [];
    const conn = {
      call: jest.fn(async (m: string, p: any) => {
        calls.push({ m, p });
        if (m === 'session.create') return session('s1');
        if (m === 'phone.attachment.put') {
          if (putFails.n > 0) { putFails.n -= 1; throw new Error('boom'); }
          return { id: 'att1', type: 'image/jpeg', bytes: 6 };
        }
        if (m === 'session.send') return { messageId: 'm' };
        if (m === 'session.messages') return { messages: [], pendingPermissions: [] };
        if (m === 'account.models') return { models: [] };
        if (m === 'safety.get') return useApp.getState().safety;
        return {};
      }),
      resume: async () => undefined,
    } as unknown as Connection;
    useApp.setState({ conn: 'online', hosts: [], sessions: {}, attention: [], projects: [{ id: 'p', name: 'App', path: '/x', lastOpenedAt: 1, archived: false } as never],
      profiles: [{ id: 'me', provider: 'claude', kind: 'claude' }] as never, compat: null as never });
    return { conn, calls };
  };
  const original = pickers.current;
  const stub = () => { pickers.current = { library: async () => [pic], camera: async () => pic }; };

  it('the + opens the picture sheet; a chosen picture shows, then goes to the Mac after the chat is made and rides the first message', async () => {
    stub();
    const { conn, calls } = setup({ n: 0 });
    liveMac(conn); // the first message goes through the app's one sender
    await render(<SafeAreaProvider initialMetrics={frame}><NewChatScreen conn={conn} projectId="p" autoFocus={false} /></SafeAreaProvider>);
    expect((screen.getByTestId('composer-options-menu').props.actions as Array<{ id: string }>).map((a) => a.id)).toEqual(['attach-library', 'attach-camera']);
    await act(async () => { await fireEvent(screen.getByTestId('composer-options-menu'), 'pressAction', { nativeEvent: { event: 'attach-library' } }); });
    await screen.findByTestId('attach-thumb-0');
    expect(calls.filter((c) => c.m === 'phone.attachment.put')).toHaveLength(0); // nothing on the Mac before Start
    await act(async () => { fireEvent.changeText(screen.getByTestId('composer'), 'look at this'); });
    await act(async () => { await fireEvent.press(screen.getByTestId('send')); });
    const order = calls.map((c) => c.m).filter((m) => ['session.create', 'phone.attachment.put', 'session.send'].includes(m));
    expect(order).toEqual(['session.create', 'phone.attachment.put', 'session.send']);
    expect(calls.find((c) => c.m === 'phone.attachment.put')!.p).toMatchObject({ sessionId: 's1', deviceId: 'self' });
    expect(calls.find((c) => c.m === 'session.send')!.p).toMatchObject({ id: 's1', input: { text: 'look at this', attachments: ['att1'] } });
    pickers.current = original;
  });

  it('never holds more than six', async () => {
    const { result } = await renderHook(() => useHeldPictures({ prepare: async (p) => ({ uri: p.uri, bytes: new Uint8Array([1]) }) }));
    await act(async () => { await result.current.add(Array.from({ length: 8 }, (_, i) => ({ ...pic, uri: `file:///${i}.jpg` }))); });
    expect(result.current.items).toHaveLength(ATTACH.max);
    expect(result.current.notice).toBe(ATTACH.copy.tooMany(ATTACH.max));
  });

  it('the system picker is asked for only after the sheet has gone (iOS drops a picker shown while a modal closes)', async () => {
    const ImagePicker = require('expo-image-picker');
    const t0 = Date.now();
    const got = original.library(3);
    expect(ImagePicker.requestMediaLibraryPermissionsAsync).not.toHaveBeenCalled();
    expect(await got).toHaveLength(1);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(ATTACH.sheetCloseMs - 20);
    expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledTimes(1);
  });
});
