import { parsePairingUrl } from '@idx/phone-core';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { openRelaySocket, pairRelay, webRandom } from '@idx/phone-relay/phone';
import type { WebSocketLike } from '@idx/protocol/rpc';

/**
 * IDX-1685: the web phone app's way home through the encrypted relay. It is used only after the page's own address (home Wi-Fi or
 * Tailscale) did not answer. The link (the relay address, the secret the Mac rotated to at pairing, and the device token) is kept
 * in this browser's local storage: unlike the page's own cookie it is not HttpOnly, so it is only as safe as this origin's scripts.
 */
export interface RelayLink { origin: string; psk: string; token: string }

const KEY = 'idx.phone.relay';

export function readRelay(store: Pick<Storage, 'getItem'> = localStorage): RelayLink | null {
  try {
    const v = JSON.parse(store.getItem(KEY) ?? 'null') as Partial<RelayLink> | null;
    return v && typeof v.origin === 'string' && typeof v.psk === 'string' && typeof v.token === 'string' ? { origin: v.origin, psk: v.psk, token: v.token } : null;
  } catch { return null; }
}

export function writeRelay(link: RelayLink | null, store: Pick<Storage, 'setItem' | 'removeItem'> = localStorage): void {
  if (link) store.setItem(KEY, JSON.stringify(link));
  else store.removeItem(KEY);
}

/** A socket over the relay for the stored link, or null (no link, or this browser has no secure random source). */
export function relaySocket(): WebSocketLike | null {
  const link = readRelay();
  const random = webRandom();
  if (!link || !random) return null;
  return openRelaySocket(link.origin, {
    psk: link.psk, token: link.token, random,
    // The Mac said this phone is no longer paired there: the stored link is no use any more.
    onUnpaired: () => writeRelay(null),
  });
}

export type RelayPairOutcome = 'ok' | 'badLink' | 'noRandom' | 'failed';

/** Pairs through the relay with the link the Mac shows (`idxr1:…`), then keeps the rotated secret and the token. */
export async function pairWithRelayLink(text: string): Promise<RelayPairOutcome> {
  const target = parsePairingUrl(text.trim());
  if (!target?.relay) return 'badLink';
  const random = webRandom();
  if (!random) return 'noRandom';
  const r = await pairRelay({ relay: target.relay, code: target.code }, {
    name: 'Web phone', appVersion: '', protocol: PHONE_COMPAT.protocol, features: PHONE_COMPAT.features.map((f) => f.id), random,
  });
  if (!r.ok) return 'failed';
  writeRelay({ origin: target.origin, psk: r.psk, token: r.token });
  return 'ok';
}
