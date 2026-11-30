import { sealedSocket } from '@idx/phone-relay/link';
import { PHONE_LINK } from '@idx/protocol/config-phone-link';
import { cleanAddress, wayOf } from '@idx/protocol/phone-ways';
import type { PairedHost } from '../hosts';
import { deviceSecurity } from '../secure/device';

/**
 * IDX-1356 (R4-2, R4-8): does this pairing's sealed link open at a found address? Only the real Mac holds the pairing's secret, so only
 * it can open the seal; a fake Mac with a copied advert cannot (it never sees the token either: that goes only inside an open seal). A
 * found address is used, kept or trusted only after this says yes. Plain pairings (no sealed secret) are never probed: false.
 */
export function linkOpensAt(h: PairedHost, found: string, ms = PHONE_LINK.handshakeMs + 1000): Promise<boolean> {
  const sec = deviceSecurity();
  const origin = cleanAddress(found);
  if (!sec || !h.link || !origin || !origin.startsWith('http://') || wayOf(origin) !== 'home') return Promise.resolve(false);
  return new Promise((resolve) => {
    let done = false;
    let sock: ReturnType<typeof sealedSocket> = null;
    const finish = (ok: boolean): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { sock?.close(); } catch { /* closed */ }
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), ms);
    try {
      sock = sealedSocket(origin, h.link!, h.token, sec, () => finish(false), undefined, () => finish(false));
    } catch {
      sock = null;
    }
    if (!sock) return finish(false);
    sock.addEventListener('open', () => finish(true));
    sock.addEventListener('close', () => finish(false));
    sock.addEventListener('error', () => finish(false));
  });
}
