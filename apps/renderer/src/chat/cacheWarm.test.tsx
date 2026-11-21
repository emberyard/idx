import { CACHE_WARM } from '#config';
import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Message, Part } from '../host/rpc';
import { renderWithIdx } from '../test/render';
import { CacheWarmChip } from './CacheWarmChip';
import { cacheWarm } from './cacheWarm';

const T0 = Date.UTC(2026, 9, 31, 10, 0, 0);
const MIN = 60_000;
const usage = (o: Record<string, unknown> = {}): Part => ({ type: 'usage', inputTokens: 5000, outputTokens: 10, durationMs: 1000, costUsd: 0, totalCostUsd: 0, totalTokens: 5000, cacheReadTokens: 4000, ...o } as Part);
const reply = (ts: number, o: Record<string, unknown> = {}): Message => ({ id: `m${ts}`, sessionId: 's1', role: 'assistant', ts, parts: [{ type: 'text', text: 'ok' }, usage(o)] });
const user = (ts: number): Message => ({ id: `u${ts}`, sessionId: 's1', role: 'user', ts, parts: [{ type: 'text', text: 'hi' }] });

describe('IDX-626: cacheWarm (the prompt-cache countdown)', () => {
  it('counts down from the end of the turn with the lifetime the CLI reported (5m), then goes cold', () => {
    const m = [user(T0 - MIN), reply(T0, { cacheTtl: '5m', cacheWriteTokens: 100 })];
    expect(cacheWarm(m, T0 + 1 * MIN)).toMatchObject({ state: 'warm', minutes: 4, ttl: '5m' });
    expect(cacheWarm(m, T0 + 4.5 * MIN)).toMatchObject({ state: 'warm', minutes: 0 });
    expect(cacheWarm(m, T0 + 5 * MIN)).toEqual({ state: 'cold', ttl: '5m' });
  });
  it('1h lifetime counts from the 1h figure', () => {
    const m = [reply(T0, { cacheTtl: '1h' })];
    expect(cacheWarm(m, T0 + 10 * MIN)).toMatchObject({ state: 'warm', minutes: 50, ttl: '1h' });
    expect(cacheWarm(m, T0 + 61 * MIN)).toEqual({ state: 'cold', ttl: '1h' });
  });
  it('a read-only turn has no split of its own: the lifetime comes from an earlier turn of the same chat', () => {
    const m = [reply(T0 - 20 * MIN, { cacheTtl: '1h', cacheWriteTokens: 900 }), user(T0 - MIN), reply(T0, {})];
    expect(cacheWarm(m, T0 + MIN)).toMatchObject({ state: 'warm', ttl: '1h' });
  });
  it('is left out (null) when the data is not enough: no lifetime ever reported, no cache in play, no usage, a message already sent', () => {
    expect(cacheWarm([reply(T0, {})], T0 + MIN)).toBeNull(); // cache tokens but no lifetime anywhere
    expect(cacheWarm([reply(T0, { cacheTtl: '5m', cacheReadTokens: undefined })], T0 + MIN)).toBeNull(); // nothing read or written
    expect(cacheWarm([reply(T0, { cacheTtl: '5m', cacheReadTokens: 0, cacheWriteTokens: 0 })], T0 + MIN)).toBeNull();
    expect(cacheWarm([{ id: 'a', sessionId: 's1', role: 'assistant', ts: T0, parts: [{ type: 'text', text: 'x' }] }], T0)).toBeNull();
    expect(cacheWarm([reply(T0, { cacheTtl: '5m' }), user(T0 + 10)], T0 + MIN)).toBeNull();
    expect(cacheWarm([], T0)).toBeNull();
  });
  it('only looks a few reports back for the lifetime', () => {
    const old = reply(T0 - 100 * MIN, { cacheTtl: '1h' });
    const later = Array.from({ length: CACHE_WARM.lookback }, (_, i) => reply(T0 - (CACHE_WARM.lookback - i) * MIN, {}));
    expect(cacheWarm([old, ...later], T0)).toBeNull();
  });
});

describe('IDX-626: the cache chip', () => {
  const session = (status: 'idle' | 'working', kind: 'claude' | 'gemini' = 'claude') => ({ s1: { id: 's1', kind, status } as never });
  it('shows "fast resend ~Nm" after a Claude turn and "next message resends the chat" once it has run out', () => {
    const now = Date.now();
    const { store } = renderWithIdx(<CacheWarmChip sessionId="s1" />, { state: { sessions: session('idle'), messages: { s1: [reply(now - 2 * MIN, { cacheTtl: '5m', cacheWriteTokens: 5 })] } } });
    expect(screen.getByTestId('cache-warm')).toHaveTextContent(/^fast resend ~[23]m left$/);
    expect(screen.getByTestId('cache-warm')).toHaveAccessibleName(/Prompt cache.*5 minutes/);
    act(() => store.setState({ messages: { s1: [reply(now - 6 * MIN, { cacheTtl: '5m', cacheWriteTokens: 5 })] } }));
    expect(screen.getByTestId('cache-warm')).toHaveTextContent(CACHE_WARM.copy.cold);
    expect(screen.getByTestId('cache-warm')).toHaveAttribute('data-state', 'cold');
  });
  it('is absent while the turn works, for other CLIs and without a reported lifetime', () => {
    const now = Date.now();
    const m = { s1: [reply(now - MIN, { cacheTtl: '5m' })] };
    renderWithIdx(<CacheWarmChip sessionId="s1" />, { state: { sessions: session('working'), messages: m } });
    expect(screen.queryByTestId('cache-warm')).toBeNull();
  });
  it('other CLI: absent', () => {
    const now = Date.now();
    renderWithIdx(<CacheWarmChip sessionId="s1" />, { state: { sessions: session('idle', 'gemini'), messages: { s1: [reply(now - MIN, { cacheTtl: '5m' })] } } });
    expect(screen.queryByTestId('cache-warm')).toBeNull();
  });
  it('no lifetime reported: absent', () => {
    const now = Date.now();
    renderWithIdx(<CacheWarmChip sessionId="s1" />, { state: { sessions: session('idle'), messages: { s1: [reply(now - MIN, {})] } } });
    expect(screen.queryByTestId('cache-warm')).toBeNull();
  });
});
