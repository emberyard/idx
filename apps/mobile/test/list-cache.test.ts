import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { Session } from '@idx/protocol/schemas';

const mockFiles = new Map<string, string>();
jest.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(_dir: unknown, name: string) { this.uri = name; }
    get exists() { return mockFiles.has(this.uri); }
    async write(t: string) { mockFiles.set(this.uri, t); }
    async text() { return mockFiles.get(this.uri) ?? ''; }
    delete() { mockFiles.delete(this.uri); }
  }
  return { File, Paths: { cache: {} } };
});
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

import { listCacheName, restoreLists, saveLists } from '../src/cache';
import { resetData, setHome, useApp } from '../src/store';

const session = (id: string, title: string): Session => ({ id, projectId: 'p', kind: 'claude', title, status: 'idle', archived: false, lastEventAt: 1 } as unknown as Session);

describe('saved list file names', () => {
  beforeEach(() => { mockFiles.clear(); resetData(); });

  it('keeps two Macs apart when their addresses differ only by a dot, a dash, or case', async () => {
    expect(listCacheName('https://a.b')).not.toBe(listCacheName('https://a-b'));
    expect(listCacheName('https://Mac').toLowerCase()).not.toBe(listCacheName('https://mac').toLowerCase());
    setHome({ projects: [], attention: [], profiles: [], snoozes: [], sessions: [session('a', 'Dot')] }, 10);
    await saveLists('https://a.b');
    resetData();
    setHome({ projects: [], attention: [], profiles: [], snoozes: [], sessions: [session('b', 'Dash')] }, 11);
    await saveLists('https://a-b');
    expect(mockFiles.size).toBe(2);
    resetData();
    expect(await restoreLists('https://a.b')).toBe(true);
    expect(Object.values(useApp.getState().sessions).map((s) => s.title)).toEqual(['Dot']);
    resetData();
    expect(await restoreLists('https://a-b')).toBe(true);
    expect(Object.values(useApp.getState().sessions).map((s) => s.title)).toEqual(['Dash']);
  });
});
