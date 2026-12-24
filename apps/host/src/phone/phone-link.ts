import type { WebSocket } from 'ws';

/** A phone socket the gateway can drive. A real WebSocket and a relay leg both fit. */
export interface PhoneLink {
  readonly readyState: number;
  /** The largest frame (bytes) this path can carry; a larger one would end a sealed session. Absent = no limit. */
  readonly maxBytes?: number | undefined;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  terminate(): void;
  ping(): void;
  onMessage(cb: (text: string) => void): void;
  onPong(cb: () => void): void;
  onClose(cb: () => void): void;
  onError(cb: (err: Error) => void): void;
}

const OPEN = 1;

/** Binary frames are dropped: the phone API is JSON text. */
export function linkFromNodeSocket(ws: WebSocket): PhoneLink {
  return {
    get readyState() { return ws.readyState; },
    send(data) { if (ws.readyState === OPEN) ws.send(data); },
    close(code, reason) { ws.close(code, reason); },
    terminate() { ws.terminate(); },
    ping() { try { ws.ping(); } catch { /* already closed */ } },
    onMessage(cb) { ws.on('message', (data, isBinary) => { if (!isBinary) cb(data.toString()); }); },
    onPong(cb) { ws.on('pong', () => cb()); },
    onClose(cb) { ws.on('close', () => cb()); },
    onError(cb) { ws.on('error', (err) => cb(err instanceof Error ? err : new Error('socket'))); },
  };
}
