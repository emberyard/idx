import type * as React from 'react';
import { describe, expect, it, jest, beforeEach } from '@jest/globals';
import { act, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

/** IDX-1113: IDX Nightly's identity, update key and Settings group; the stable app shows and does none of it. */

const mockStore: Record<string, string> = {};
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (k: string) => mockStore[k] ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => { mockStore[k] = v; }),
  deleteItemAsync: jest.fn(async (k: string) => { delete mockStore[k]; }),
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
}));
const mockUpdates = {
  isEnabled: true, isEmbeddedLaunch: true, updateId: 'embedded', manifest: {},
  setUpdateRequestHeadersOverride: jest.fn(),
  checkForUpdateAsync: jest.fn(async (): Promise<unknown> => ({ isAvailable: false })),
  fetchUpdateAsync: jest.fn(async (): Promise<unknown> => ({ isNew: true, manifest: { id: 'u2' } })),
  reloadAsync: jest.fn(async () => undefined),
};
jest.mock('expo-updates', () => mockUpdates);

const frame = { frame: { x: 0, y: 0, width: 440, height: 956 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>;
const host = { origin: 'http://127.0.0.1:47625', deviceId: 'd', token: 'ab'.repeat(32), label: 'Mac', pairedAt: 1 };

function load(variant: string | undefined) {
  if (variant) process.env.EXPO_PUBLIC_IDX_VARIANT = variant; else delete process.env.EXPO_PUBLIC_IDX_VARIANT;
  process.env.EXPO_PUBLIC_IDX_SHA = '1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6f7a8b9c0d';
  process.env.EXPO_PUBLIC_IDX_BUILT_AT = '2026-11-21T06:40:00Z';
  return { u: require('../src/nightly/updates') as typeof import('../src/nightly/updates'), s: require('../src/nightly/NightlySection') as typeof import('../src/nightly/NightlySection'), app: require('../src/store') as typeof import('../src/store') };
}

describe('IDX Nightly (IDX-1113)', () => {
  beforeEach(() => { require('../src/nightly/updates').useNightly.setState({ phase: 'idle', pending: null, rolledBackFrom: null, refusedProtocol: null, checkedAt: null }); for (const k of Object.keys(mockStore)) delete mockStore[k]; jest.clearAllMocks(); });

  it('the update key is the SHA-256 of the device token (what the Mac stores), never the token', () => {
    const { u } = load('nightly');
    // Vectors from node:crypto (the Mac's hash): the device token, empty, multi-byte, and a two-block input.
    const vectors: Array<[string, string]> = [
      [host.token, '271a413bd339c5709fdceaec41f14f11e9fbfb5042d72d331c65f32b284cd09a'],
      ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
      ['é€😀', 'df9226927fd572c1ee66eec85de1bb139497614899f36e4e90474cb71f6ef9d0'],
      ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ];
    for (const [t, want] of vectors) expect(u.updateKey(t)).toBe(want);
    expect(u.updateKey(host.token)).not.toContain(host.token);
  });

  it('takes an update only when the Mac speaks its protocol', () => {
    const { u } = load('nightly');
    expect(u.protocolOk(1, { current: 1, min: 1 })).toBe(true);
    expect(u.protocolOk(2, { current: 1, min: 1 })).toBe(false);
    expect(u.protocolOk(1, null)).toBe(false);
  });

  it('the stable app shows no Nightly group and never asks for updates', async () => {
    const { u, s } = load(undefined);
    expect(u.isNightly()).toBe(false);
    await render(wrap(<s.NightlySection />));
    expect(screen.queryByTestId('nightly-section')).toBeNull();
    await act(async () => { await u.checkNow(host); });
    expect(mockUpdates.checkForUpdateAsync).not.toHaveBeenCalled();
  });

  it('Nightly shows its build line, downloads a newer update the Mac speaks, and refuses one it does not', async () => {
    const { u, s, app } = load('nightly');
    app.useApp.setState({ hosts: [host], compat: { source: 'info', hostVersion: '0.90.0-nightly.1', protocol: { current: 1, min: 1 }, features: new Set(), phoneMin: null, phoneLatest: null, verdict: 'ok' } as never });
    await render(wrap(<s.NightlySection />));
    expect(screen.getByTestId('nightly-line')).toHaveTextContent(/^Nightly · 1a2b3c4d5 · /);
    mockUpdates.checkForUpdateAsync.mockResolvedValueOnce({ isAvailable: true, manifest: { id: 'u2', extra: { idx: { sha: 'f'.repeat(40), short: 'fffffffff', builtAt: '2026-11-21T07:00:00Z', protocolVersion: 1, changes: [{ number: 1170, title: 'Faster chat list' }] } } } });
    await act(async () => { await u.checkNow(host); });
    expect(mockUpdates.setUpdateRequestHeadersOverride).toHaveBeenCalledWith({ 'idx-update-key': u.updateKey(host.token) });
    expect(mockUpdates.fetchUpdateAsync).toHaveBeenCalled();
    expect(u.useNightly.getState().phase).toBe('ready');
    expect(JSON.parse(mockStore['idx.nightly.pending']!)).toEqual({ id: 'u2', short: 'fffffffff' });
    mockUpdates.checkForUpdateAsync.mockResolvedValueOnce({ isAvailable: true, manifest: { id: 'u3', extra: { idx: { sha: 'e'.repeat(40), short: 'eeeeeeeee', builtAt: '2026-11-21T08:00:00Z', protocolVersion: 2, changes: [] } } } });
    await act(async () => { u.useNightly.setState({ phase: 'idle' }); await u.checkNow(host); });
    expect(u.useNightly.getState()).toMatchObject({ phase: 'refused', refusedProtocol: 2 });
    expect(mockUpdates.fetchUpdateAsync).toHaveBeenCalledTimes(1);
  });

  it('a Mac that does not answer is said plainly', async () => {
    const { u } = load('nightly');
    mockUpdates.checkForUpdateAsync.mockRejectedValueOnce(new Error('offline'));
    await u.checkNow(host);
    expect(u.useNightly.getState().phase).toBe('unreachable');
  });
});

describe('links (IDX-1113)', () => {
  it('open chats and pairing in both apps’ schemes, nothing else', () => {
    const { chatIdFromLink } = require('../src/links') as typeof import('../src/links');
    expect(chatIdFromLink('idx://chat/abc')).toBe('abc');
    expect(chatIdFromLink('idx-nightly://chat/abc')).toBe('abc');
    expect(chatIdFromLink('other://chat/abc')).toBeNull();
  });
});
