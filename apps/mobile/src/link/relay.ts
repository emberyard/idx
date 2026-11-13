import { b64urlDecode } from './b64';

/** A socket the phone can script in tests. No real relay is contacted. */
export interface RelaySocket {
  send(text: string): void;
  close(code?: number): void;
  readonly buffered: string[];
  onMessage?: ((text: string) => void) | undefined;
}

export interface RelayEvents {
  onFrame(body: string): void;
  onAuthed(deviceId: string): void;
  onClose(code: number): void;
  onStatus?(offlineSince: number | null): void;
}

const MAX_BODY = 87_382;

/**
 * Device side of `wss://<relay>/v1/dev/<macId>` (R1, R7).
 * `loopback` may use `ws://`. Anything else must be `wss://`.
 */
export function deviceSocketUrl(relayHost: string, macId: string): string {
  const loopback = relayHost.startsWith('127.') || relayHost.startsWith('localhost');
  if (relayHost.includes('://')) {
    if (relayHost.startsWith('ws://') && !loopback) throw new Error('relay');
    if (!relayHost.startsWith('wss://') && !relayHost.startsWith('ws://')) throw new Error('relay');
    const base = relayHost.replace(/\/$/, '');
    return `${base}/v1/dev/${macId}`;
  }
  const scheme = loopback ? 'ws' : 'wss';
  return `${scheme}://${relayHost}/v1/dev/${macId}`;
}

export function attachRelay(sock: RelaySocket, events: RelayEvents): { sendFrame(body: string): void; stop(): void } {
  let stopped = false;
  const take = (text: string): void => {
    if (stopped) return;
    let msg: { type?: unknown; body?: unknown; deviceId?: unknown; code?: unknown; offlineSince?: unknown };
    try { msg = JSON.parse(text) as typeof msg; } catch { events.onClose(4000); return; }
    if (msg.type === 'authed' && typeof msg.deviceId === 'string') { events.onAuthed(msg.deviceId); return; }
    if (msg.type === 'status') {
      events.onStatus?.(typeof msg.offlineSince === 'number' ? msg.offlineSince : null);
      return;
    }
    if (msg.type !== 'frame' || typeof msg.body !== 'string') return;
    if (msg.body.length > MAX_BODY + 2) { events.onClose(4000); return; }
    const kind = msg.body.slice(0, 2);
    if (kind !== 'h.' && kind !== 't.') { events.onClose(4000); return; }
    try { b64urlDecode(msg.body.slice(2)); } catch { events.onClose(4000); return; }
    events.onFrame(msg.body);
  };
  const orig = sock as RelaySocket & { onMessage?: (text: string) => void };
  orig.onMessage = take;
  return {
    sendFrame(body: string): void {
      if (stopped) return;
      sock.send(JSON.stringify({ type: 'frame', to: 'mac', body }));
    },
    stop(): void {
      stopped = true;
      sock.close();
    },
  };
}

/** In-memory socket. `push` is what the relay would send. `buffered` is what the phone sent. */
export function fakeRelaySocket(): RelaySocket & { push(text: string): void; onMessage?: (text: string) => void; closed: number | null } {
  const buffered: string[] = [];
  const sock: RelaySocket & { push(text: string): void; onMessage?: (text: string) => void; closed: number | null } = {
    buffered,
    closed: null,
    send(text: string): void { buffered.push(text); },
    close(code?: number): void { sock.closed = code ?? 1000; },
    push(text: string): void { sock.onMessage?.(text); },
  };
  return sock;
}
