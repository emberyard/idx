import { decodePairingQr, type PairingQr } from '@idx/link';
import type { RelaySocket } from './relay';
import { deviceSocketUrl } from './relay';
import { ticketBearer } from './pair';

type RNWebSocket = new (url: string, protocols: string[] | undefined, options: { headers: Record<string, string> }) => WebSocket;

/** Opens the device socket. Sends wait until the socket is open. Incoming text is queued until a listener is set. */
export function openRelaySocket(url: string, bearer: string): RelaySocket {
  const Ctor = globalThis.WebSocket as unknown as RNWebSocket;
  const ws = new Ctor(url, undefined, { headers: { Authorization: `Bearer ${bearer}` } });
  const pending: string[] = [];
  const queued: string[] = [];
  let open = false;
  const sock: RelaySocket = {
    buffered: [],
    send(text: string): void {
      sock.buffered.push(text);
      if (open) ws.send(text);
      else pending.push(text);
    },
    close(code?: number): void { ws.close(code); },
  };
  ws.addEventListener('open', () => {
    open = true;
    for (const text of pending.splice(0)) ws.send(text);
  });
  ws.addEventListener('message', (event: Event) => {
    const data = typeof event === 'object' && event !== null && 'data' in event ? String((event as { data: unknown }).data) : '';
    if (sock.onMessage) sock.onMessage(data);
    else queued.push(data);
  });
  const assign = sock as RelaySocket;
  let listener: ((text: string) => void) | undefined;
  Object.defineProperty(assign, 'onMessage', {
    configurable: true,
    get: () => listener,
    set: (fn: ((text: string) => void) | undefined) => {
      listener = fn;
      if (!fn) return;
      for (const text of queued.splice(0)) fn(text);
    },
  });
  return sock;
}

export function relayUrlFor(qr: PairingQr): string {
  return deviceSocketUrl(qr.relayHost, qr.macId);
}

export function bearerFor(url: string): string {
  const qr = decodePairingQr(url);
  const ticket = ticketBearer(qr.secret);
  qr.secret.fill(0);
  return ticket;
}
