import { z } from 'zod';

export const JSONRPC = '2.0' as const;

export const RpcErrorCode = {
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  InternalError: -32603,
  /** The caller may not do this (e.g. a window calling a desktop-main-only method). */
  Forbidden: -32003,
  NotFound: -32004,
  Conflict: -32005,
  Timeout: -32010,
  /** IDX-46: no usable `claude` CLI; `data` is the `ClaudeCheck` that failed. The UI offers install / set path. */
  ClaudeNotFound: -32020,
  /** IDX-38: no usable `gemini` CLI (and no `agy` fallback); `data` is the `GeminiCheck` that failed. */
  GeminiNotFound: -32021,
  /** IDX-458: no usable `grok` CLI; `data` is the `GrokCheck` that failed. The UI shows the install command. */
  GrokNotFound: -32022,
  /** IDX-459: no usable Cursor CLI (`cursor-agent`); `data` is the `CursorCheck` that failed. */
  CursorNotFound: -32023,
  /** IDX-969: no usable `kimi` CLI; `data` is the `KimiCheck` that failed. */
  KimiNotFound: -32024,
  /** IDX-1167: no usable `codex` CLI; `data` is the `CodexCheck` that failed. */
  CodexNotFound: -32060,
  /** IDX-970: no usable `opencode` CLI; `data` is the `OpenCodeCheck` that failed. */
  OpenCodeNotFound: -32025,
  /** IDX-971: no usable DeepSeek Harness (`dsh`); `data` is the `DshCheck` that failed. */
  DshNotFound: -32026,
  Closed: -32011,
  /** IDX-746: the peer is too old for this feature (`data` = `{ feature, since }`). Distinct from `Forbidden`, which is policy. */
  NotSupported: -32030,
} as const;

export class RpcError extends Error {
  readonly code: number;
  readonly data: unknown;
  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
    this.data = data;
  }
}

const RequestFrame = z.object({ jsonrpc: z.literal(JSONRPC), id: z.number().int(), method: z.string().min(1), params: z.unknown() });
const NotificationFrame = z.object({ jsonrpc: z.literal(JSONRPC), method: z.string().min(1), params: z.unknown() });
const ErrorFrame = z.object({
  jsonrpc: z.literal(JSONRPC),
  id: z.number().int().nullable(),
  error: z.object({ code: z.number().int(), message: z.string(), data: z.unknown().optional() }),
});
const ResultFrame = z.object({ jsonrpc: z.literal(JSONRPC), id: z.number().int(), result: z.unknown() });

export type RequestFrame = z.infer<typeof RequestFrame>;
export type NotificationFrame = z.infer<typeof NotificationFrame>;
export type ErrorFrame = z.infer<typeof ErrorFrame>;
export type ResultFrame = z.infer<typeof ResultFrame>;

export type DecodedFrame =
  | { kind: 'request'; frame: RequestFrame }
  | { kind: 'notification'; frame: NotificationFrame }
  | { kind: 'result'; frame: ResultFrame }
  | { kind: 'error'; frame: ErrorFrame };

export function decodeFrame(raw: string): DecodedFrame | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  if ('method' in value) {
    if ('id' in value) {
      const r = RequestFrame.safeParse(value);
      return r.success ? { kind: 'request', frame: r.data } : null;
    }
    const n = NotificationFrame.safeParse(value);
    return n.success ? { kind: 'notification', frame: n.data } : null;
  }
  if ('error' in value) {
    const e = ErrorFrame.safeParse(value);
    return e.success ? { kind: 'error', frame: e.data } : null;
  }
  if ('result' in value) {
    const s = ResultFrame.safeParse(value);
    return s.success ? { kind: 'result', frame: s.data } : null;
  }
  return null;
}

export const encodeRequest = (id: number, method: string, params: unknown): string =>
  JSON.stringify({ jsonrpc: JSONRPC, id, method, params });

export const encodeResult = (id: number, result: unknown): string => JSON.stringify({ jsonrpc: JSONRPC, id, result });

export const encodeError = (id: number | null, err: RpcError): string =>
  JSON.stringify({
    jsonrpc: JSONRPC,
    id,
    error: { code: err.code, message: err.message, ...(err.data === undefined ? {} : { data: err.data }) },
  });

export const encodeNotification = (method: string, params: unknown): string =>
  JSON.stringify({ jsonrpc: JSONRPC, method, params });

export function toRpcError(err: unknown): RpcError {
  if (err instanceof RpcError) return err;
  return new RpcError(RpcErrorCode.InternalError, err instanceof Error ? err.message : String(err));
}
