import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PHONE_REMOTE, PROTOCOL_VERSION } from '../src/config.js';
import { PHONE_COMPAT, compareVersions, featureOfMethod, isVersionString, legacyFeatures, protocolsCompatible } from '../src/config-compat.js';
import { createRpcClient, decodeLenient, RpcErrorCode, type WebSocketLike } from '../src/rpc/index.js';
import { methods } from '../src/schemas/methods.js';

describe('IDX-746 compatibility table', () => {
  it('keeps the protocol number in one place and every feature method real and phone-allowed', () => {
    expect(PHONE_COMPAT.protocol.current).toBe(PROTOCOL_VERSION);
    expect(PHONE_COMPAT.protocol.min).toBeLessThanOrEqual(PHONE_COMPAT.protocol.current);
    for (const f of PHONE_COMPAT.features) {
      expect(isVersionString(f.since), f.id).toBe(true);
      for (const m of f.methods) {
        expect(Object.keys(methods), `${f.id}: ${m}`).toContain(m);
        expect(PHONE_REMOTE.methods as readonly string[], `${f.id}: ${m}`).toContain(m);
      }
    }
    expect(new Set(PHONE_COMPAT.features.map((f) => f.id)).size).toBe(PHONE_COMPAT.features.length);
    expect(PHONE_COMPAT.notSupportedCode).toBe(RpcErrorCode.NotSupported);
    expect(PHONE_COMPAT.notSupportedCode).not.toBe(RpcErrorCode.Forbidden);
  });

  it('knows what past releases support (from the v0.1.5x tags)', () => {
    expect(legacyFeatures('0.1.50')).toEqual([]);
    expect(legacyFeatures('0.1.51')).toEqual(['chat.core']);
    expect(legacyFeatures('0.1.57')).toEqual(['chat.core', 'alerts.webpush', 'bypass.phone', 'snooze.wake']);
    expect(legacyFeatures('0.1.59')).toEqual(['chat.core', 'alerts.webpush', 'bypass.phone', 'snooze.wake', 'results.v1', 'pair.native']);
    expect(legacyFeatures('0.1.60')).toContain('hello.v1');
    expect(legacyFeatures('nonsense')).toEqual([]);
  });

  it('the iPhone app sends its real version (appInfo.ts equals app.json)', () => {
    const root = join(__dirname, '..', '..', '..', 'apps', 'mobile');
    const app = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8')) as { expo: { version: string } };
    expect(readFileSync(join(root, 'src', 'appInfo.ts'), 'utf8')).toContain(`APP_VERSION = '${app.expo.version}'`);
  });

  it('compares versions and protocol ranges', () => {
    expect(compareVersions('0.1.9', '0.1.10')).toBeLessThan(0);
    expect(compareVersions('1.0.0', '0.9.99')).toBeGreaterThan(0);
    expect(compareVersions('0.1.60-beta.1', '0.1.60')).toBe(0);
    expect(isVersionString('0.1.59')).toBe(true);
    for (const bad of ['', '1.2', 'x.y.z', '1.2.3\n', 'a'.repeat(40), 5, null]) expect(isVersionString(bad), String(bad)).toBe(false);
    expect(protocolsCompatible({ current: 1, min: 1 }, { current: 2, min: 1 })).toBe(true);
    expect(protocolsCompatible({ current: 1, min: 1 }, { current: 3, min: 2 })).toBe(false);
    expect(protocolsCompatible({ current: 3, min: 2 }, { current: 1, min: 1 })).toBe(false);
    expect(featureOfMethod('session.result')?.id).toBe('results.v1');
    expect(featureOfMethod('host.ping')).toBeUndefined();
  });
});

describe('IDX-746 tolerant decoding', () => {
  const Status = z.enum(['idle', 'working']);
  const Item = z.object({ id: z.string(), status: Status });
  const List = z.array(Item);

  it('drops only the items it cannot read and keeps the list', () => {
    const r = decodeLenient(List, [{ id: 'a', status: 'idle' }, { id: 'b', status: 'dreaming' }, { id: 'c', status: 'working' }, { id: 5, status: 'idle' }]);
    expect(r).toEqual({ ok: true, data: [{ id: 'a', status: 'idle' }, { id: 'c', status: 'working' }], dropped: 2 });
  });
  it('drops the innermost list item (one bad part does not cost the whole message)', () => {
    const Msg = z.object({ messages: z.array(z.object({ id: z.string(), parts: z.array(z.object({ type: z.enum(['text']), text: z.string() })) })) });
    const r = decodeLenient(Msg, { messages: [{ id: 'm', parts: [{ type: 'text', text: 'hi' }, { type: 'hologram' }] }] });
    expect(r).toEqual({ ok: true, data: { messages: [{ id: 'm', parts: [{ type: 'text', text: 'hi' }] }] }, dropped: 1 });
  });
  it('is the plain parse when nothing is wrong, and fails when the shape itself is wrong', () => {
    expect(decodeLenient(List, [])).toEqual({ ok: true, data: [], dropped: 0 });
    expect(decodeLenient(z.object({ pong: z.literal(true) }), { pong: false })).toEqual({ ok: false });
    expect(decodeLenient(List, 'nope')).toEqual({ ok: false });
  });
  it('does not touch the caller\'s value', () => {
    const input = [{ id: 'a', status: 'x' }];
    decodeLenient(List, input);
    expect(input).toHaveLength(1);
  });
});

class Sock implements WebSocketLike {
  readyState = 1;
  sent: string[] = [];
  private l = new Map<string, Array<(e: unknown) => void>>();
  send(d: string): void { this.sent.push(d); }
  close(): void { /* test */ }
  addEventListener(t: 'open' | 'close' | 'error' | 'message', f: (e: unknown) => void): void { this.l.set(t, [...(this.l.get(t) ?? []), f]); }
  emit(t: string, e: unknown): void { for (const f of this.l.get(t) ?? []) f(e); }
}

describe('IDX-746 rpc client, lenient', () => {
  const sessions = [{ id: 'a' }];
  it('strict by default; lenient drops bad items, counts them, and counts unknown events', async () => {
    const run = async (lenient: boolean) => {
      const s = new Sock();
      const skipped: Array<{ kind: string; name: string; count: number }> = [];
      const c = createRpcClient(s, { lenient, onSkipped: (i) => skipped.push(i) });
      const p = c.call('project.list', {});
      await c.ready;
      await Promise.resolve();
      const id = (JSON.parse(s.sent[0]!) as { id: number }).id;
      s.emit('message', { data: JSON.stringify({ jsonrpc: '2.0', id, result: [{ nope: sessions }] }) });
      s.emit('message', { data: JSON.stringify({ jsonrpc: '2.0', method: 'future.event', params: {} }) });
      return { p, skipped };
    };
    const strict = await run(false);
    await expect(strict.p).rejects.toMatchObject({ code: RpcErrorCode.InternalError });
    expect(strict.skipped).toEqual([]);
    const tolerant = await run(true);
    await expect(tolerant.p).resolves.toEqual([]);
    expect(tolerant.skipped).toHaveLength(2);
    expect(tolerant.skipped).toEqual(expect.arrayContaining([{ kind: 'event', name: 'future.event', count: 1 }, { kind: 'item', name: 'project.list', count: 1 }]));
  });
});
