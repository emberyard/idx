import { useState } from 'react';
import { createPairingQr, generateX25519 } from '@idx/link';
import { Button, Chip, Field, Input, Notice } from '../kit';
import { Header } from '../parts/ui';
import { COPY } from './constants';
import { b64url } from './codec';
import { createDeviceKey, noisePublicB64, toStored } from './keys';
import { saveRecord } from './idb';
import { guestExpiry } from './powers';
import { RelaySession, type RelaySocket } from './session';

/**
 * Pair from the Mac's QR (`idx://pair?v=2…`). The kind must be the one the Mac chose when it showed the code.
 * The screen stays off until Labs reports Use anywhere.
 */
export function LinkScreen({ connect, now = () => Date.now() }: { connect?: (url: string, token: string) => RelaySocket; now?: () => number }) {
  const [qr, setQr] = useState('');
  const [name, setName] = useState('Browser');
  const [kind, setKind] = useState<'browser' | 'guest'>('guest');
  const [line, setLine] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pair = async () => {
    setBusy(true);
    setLine(null);
    try {
      const key = await createDeviceKey();
      const session = new RelaySession({
        connect: connect ?? browserConnect,
        now,
        noise: key.noise,
      });
      const at = now();
      const done = await session.pair({ qrUrl: qr.trim(), kind, name, noise: key.noise, now: at });
      const expiresAt = kind === 'guest' ? guestExpiry(at) : undefined;
      await saveRecord({
        stored: toStored(key),
        kind,
        name: name.trim(),
        macId: session.macId,
        relayUrl: relayBaseOf(qr.trim()),
        deviceId: done.deviceId,
        relayToken: done.relayToken,
        ...(expiresAt !== undefined ? { expiresAt } : {}),
      });
      setLine(kind === 'guest' ? COPY.guestWrite : COPY.keyHint);
    } catch (e) {
      setLine(publicPairError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="screen" data-testid="link-screen">
      <Header back title={COPY.pair} />
      <div className="form link-form">
      <Field label="QR code">
        <Input data-testid="link-qr" aria-label="QR code" value={qr} onChange={(e) => setQr(e.target.value)} />
      </Field>
      <Field label="Name">
        <Input data-testid="link-name" aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <fieldset className="pick">
        <legend>{COPY.kind}</legend>
        <Chip variant="filter" aria-pressed={kind === 'guest'} data-testid="link-kind-guest" onClick={() => setKind('guest')}>{COPY.guestKind}</Chip>
        <Chip variant="filter" aria-pressed={kind === 'browser'} data-testid="link-kind-browser" onClick={() => setKind('browser')}>{COPY.ownerKind}</Chip>
      </fieldset>
      {line ? <Notice data-testid="link-line">{line}</Notice> : null}
      <Button variant="primary" wide data-testid="link-pair" disabled={busy || qr.trim() === ''} onClick={() => void pair()}>{COPY.pairAction}</Button>
      {kind === 'guest' ? <Notice data-testid="relay-look-only">{COPY.guestWrite}</Notice> : <p data-testid="link-key-hint">{COPY.keyHint}</p>}
      </div>
    </main>
  );
}

/** The QR holds the pairing secret. A failure on screen never repeats that URL. */
export function publicPairError(e: unknown): string {
  const msg = e instanceof Error ? e.message : '';
  if (msg.length === 0 || /idx:\/\/|pair\?|secret|psk|token/i.test(msg)) return COPY.pairFailed;
  return msg;
}

function relayBaseOf(url: string): string {
  const r = new URL(url.replace('idx://pair?', 'https://pair?'));
  return `wss://${r.searchParams.get('r') ?? ''}`;
}

/**
 * A page cannot set `Authorization` on a WebSocket, and the token must not sit in the URL.
 * After connect the first frame is `{type:'auth', token, nonce}`. The nonce is single use.
 */
export function browserConnect(url: string, token: string): RelaySocket {
  const ws = new WebSocket(url);
  const nonce = b64url(crypto.getRandomValues(new Uint8Array(16)));
  ws.addEventListener('open', () => {
    ws.send(JSON.stringify({ type: 'auth', token, nonce }));
  });
  return {
    send: (data) => ws.send(data),
    close: () => ws.close(),
    addEventListener: (type, fn) => {
      if (type === 'open') ws.addEventListener('open', () => fn({}));
      if (type === 'message') ws.addEventListener('message', (e) => fn({ data: typeof e.data === 'string' ? e.data : '' }));
      if (type === 'close') ws.addEventListener('close', () => fn({}));
      if (type === 'error') ws.addEventListener('error', () => fn({}));
    },
  };
}

/** Used by tests that need a QR the Mac would show. Not a network call. */
export function sampleQr(now: number): string {
  const mac = generateX25519();
  return createPairingQr({ relayHost: 'relay.example', macStaticPub: mac.publicKey, now }).url;
}
