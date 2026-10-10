import { describe, expect, it } from 'vitest';
import {
  RpcError, RpcErrorCode, decodeFrame, encodeError, encodeNotification, encodeRequest, encodeResult, toRpcError,
} from '../src/rpc/wire.js';

describe('wire', () => {
  it('round-trips requests, results, errors and notifications', () => {
    expect(decodeFrame(encodeRequest(1, 'host.ping', {}))).toEqual({
      kind: 'request', frame: { jsonrpc: '2.0', id: 1, method: 'host.ping', params: {} },
    });
    expect(decodeFrame(encodeResult(1, { pong: true }))).toEqual({
      kind: 'result', frame: { jsonrpc: '2.0', id: 1, result: { pong: true } },
    });
    expect(decodeFrame(encodeError(2, new RpcError(RpcErrorCode.NotFound, 'nope', { x: 1 })))).toEqual({
      kind: 'error', frame: { jsonrpc: '2.0', id: 2, error: { code: -32004, message: 'nope', data: { x: 1 } } },
    });
    expect(decodeFrame(encodeNotification('project.changed', { a: 1 }))).toEqual({
      kind: 'notification', frame: { jsonrpc: '2.0', method: 'project.changed', params: { a: 1 } },
    });
  });

  it('rejects garbage', () => {
    expect(decodeFrame('not json')).toBeNull();
    expect(decodeFrame('42')).toBeNull();
    expect(decodeFrame(JSON.stringify({ jsonrpc: '1.0', id: 1, method: 'x' }))).toBeNull();
    expect(decodeFrame(JSON.stringify({ jsonrpc: '2.0', id: 1 }))).toBeNull();
  });

  it('wraps unknown errors as InternalError and keeps RpcErrors', () => {
    const plain = toRpcError(new Error('boom'));
    expect(plain.code).toBe(RpcErrorCode.InternalError);
    expect(plain.message).toBe('boom');
    const rpc = new RpcError(RpcErrorCode.Conflict, 'c');
    expect(toRpcError(rpc)).toBe(rpc);
  });
});
