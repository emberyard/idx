import { findPair, type FindError } from '@idx/phone-relay/find';
import { PHONE_FIND } from '@idx/protocol/config-phone-find';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { APP_VERSION } from '../appInfo';
import { FIND_ID_RE, keptAddresses, loadHosts, type PairedHost } from '../hosts';
import { deviceSecurity } from '../secure/device';
import type { FoundMac } from './finder';

const C = PHONE_FIND.copy;

/** The words for each answer that ends a find request ("cancelled" shows nothing: the person tapped Cancel). */
export const FIND_ERROR_COPY: Record<Exclude<FindError, 'cancelled'>, string> = {
  macClosed: C.macClosed, denied: C.denied2, ignored: C.ignored, busy: C.busy, limited: C.limited, expired: C.expired, failed: C.failed, full: C.full,
};

export type PairFoundResult = { ok: true; host: PairedHost; replaced?: string } | { ok: false; error: FindError };

/**
 * IDX-1356: pairs with a Mac found on this Wi-Fi (`origin` = its sealed listener as resolved). The phone shows the code (`onCode`), the
 * person clicks Allow on the Mac, and the host is built as a sealed QR pairing is (`net.ts` `pair()`), plus the Mac's public id. Nothing
 * is stored here: the caller puts the host in the Keychain.
 */
export async function pairFound(mac: FoundMac, origin: string, scope: string, opts: {
  onCode: (code: string) => void;
  cancel: { current: boolean; close?: () => void };
  /** Tests only. */
  pair?: typeof findPair;
}): Promise<PairFoundResult> {
  const sec = deviceSecurity();
  if (!sec) return { ok: false, error: 'failed' };
  // Pairing this Mac again: the earlier pairing is named (only after Allow, inside the exchange) so the Mac ends it.
  const before = (await loadHosts().catch(() => [] as PairedHost[])).find((h) => h.find?.id === mac.id);
  const r = await (opts.pair ?? findPair)({
    origin, scope, name: PHONE_REMOTE.pairPage.defaultName, appVersion: APP_VERSION, sec, onCode: opts.onCode, cancel: opts.cancel,
    replaces: before ? { deviceId: before.deviceId, token: before.token } : undefined,
  });
  if (!r.ok) return r;
  // Kept only in the shape the Keychain list accepts (a host that does not read back would be gone on the next launch).
  if (!/^[0-9a-f]{32}$/.test(r.room)) return { ok: false, error: 'failed' };
  const addresses = keptAddresses(origin, r.addresses);
  const id = r.findId && FIND_ID_RE.test(r.findId) ? r.findId : mac.id;
  return { ok: true, host: {
    origin, deviceId: r.deviceId, token: r.token, label: mac.name, pairedAt: Date.now(),
    ...(addresses.length ? { addresses } : {}), link: { psk: r.psk, room: r.room },
    ...(r.stepUpMacId ? { stepUp: { macId: r.stepUpMacId } } : {}), find: { id },
  }, ...(before ? { replaced: before.deviceId } : {}) };
}
