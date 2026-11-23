import { findPair, type FindError } from '@idx/phone-relay/find';
import { deviceInfo } from '../deviceInfo';
import { PHONE_FIND, findPairingOn } from '@idx/protocol/config-phone-find';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { APP_VERSION } from '../appInfo';
import { addHost, dropPairing, FIND_ID_RE, keptAddresses, loadHosts, refoundHost, type PairedHost } from '../hosts';
import { linkOpensAt } from './probe';
import { deviceSecurity } from '../secure/device';
import type { FoundMac } from './finder';

const C = PHONE_FIND.copy;

/** The words for each answer that ends a find request ("cancelled" shows nothing: the person tapped Cancel). */
export const FIND_ERROR_COPY: Record<Exclude<FindError, 'cancelled'>, string> = {
  macClosed: C.macClosed, denied: C.denied2, ignored: C.ignored, busy: C.busy, limited: C.limited, expired: C.expired, failed: C.failed, full: C.full, later: C.later, qr: C.qr,
};

/**
 * `hosts`: the Keychain list after this pairing (already saved). `reused`: this phone's stored sealed link opened at the found address,
 * so it is the real Mac and nothing was paired. `replaced`: the earlier pairing this one replaced (proven, and dropped).
 */
export type PairFoundResult = { ok: true; host: PairedHost; hosts: PairedHost[]; replaced?: string; reused?: true } | { ok: false; error: FindError };

/**
 * A Mac this phone holds a SEALED pairing with, found at `origin`: its stored link is tried there and, if it opens (only the real Mac
 * can open it), that address goes first and the pairing is used. Nothing is paired and nothing new is sent; null when it does not open.
 */
export async function reuseFound(mac: Pick<FoundMac, 'id'>, origin: string, probe: typeof linkOpensAt = linkOpensAt): Promise<(PairFoundResult & { ok: true }) | null> {
  const before = (await loadHosts().catch(() => [] as PairedHost[])).find((h) => h.find?.id === mac.id && h.link !== undefined);
  if (!before || !(await probe(before, origin).catch(() => false))) return null;
  const updated = await refoundHost(before.origin, origin).catch(() => null);
  return { ok: true, host: updated ?? before, hosts: await loadHosts(), reused: true };
}

/**
 * IDX-1356: pairs with a Mac found on this Wi-Fi (`origin` = its sealed listener as resolved). The phone shows the code (`onCode`), the
 * person picks it on the Mac, and the host is built as a sealed QR pairing is (`net.ts` `pair()`), plus the Mac's public id. The host
 * is saved in the Keychain here (R5-4); a Keychain error is thrown. R4-2:
 * - A Mac whose id this phone already holds a SEALED pairing for: its stored link is tried at the found address first; if it opens, that
 *   is the real Mac and the pairing is just used (`reused`), nothing new is made.
 * - Pairing again sends only the old device id and a proof with the old sealed secret (never a token). The old entry is replaced only
 *   when the Mac proved back that it held that secret (`replaceProven`) AND the new sealed link has opened once at that address;
 *   otherwise both entries stay (a fake Mac with a copied advert never removes the real one).
 */
export async function pairFound(mac: FoundMac, origin: string, scope: string, opts: {
  onCode: (code: string) => void;
  cancel: { current: boolean; close?: () => void };
  /** Tests only. */
  pair?: typeof findPair;
  probe?: typeof linkOpensAt;
}): Promise<PairFoundResult> {
  const sec = deviceSecurity();
  if (!sec) return { ok: false, error: 'failed' };
  const probe = opts.probe ?? linkOpensAt;
  const before = (await loadHosts().catch(() => [] as PairedHost[])).find((h) => h.find?.id === mac.id && h.link !== undefined);
  const again = before ? await reuseFound(mac, origin, probe) : null;
  if (again) {
    if (opts.cancel.current) return { ok: false, error: 'cancelled' };
    return again;
  }
  if (opts.cancel.current) return { ok: false, error: 'cancelled' };
  // R6-1: pairing a new phone by finding does not ship: past the stored link there is nothing to do but scan the QR.
  if (!findPairingOn()) return { ok: false, error: 'qr' };
  const r = await (opts.pair ?? findPair)({
    origin, scope, name: PHONE_REMOTE.pairPage.defaultName, appVersion: APP_VERSION, device: { ...deviceInfo() }, sec, onCode: opts.onCode, cancel: opts.cancel,
    replaces: before?.link ? { deviceId: before.deviceId, psk: before.link.psk } : undefined,
  });
  if (!r.ok) return r;
  // Kept only in the shape the Keychain list accepts (a host that does not read back would be gone on the next launch).
  if (!/^[0-9a-f]{32}$/.test(r.room)) return { ok: false, error: 'failed' };
  // R5-1: a real Mac always issues a fresh device id. One this phone already holds came from the phone itself (the replace message):
  // that answer is a fake's, and nothing of it is kept.
  if ((await loadHosts().catch(() => [] as PairedHost[])).some((h) => h.deviceId === r.deviceId)) return { ok: false, error: 'failed' };
  const addresses = keptAddresses(origin, r.addresses);
  const id = r.findId && FIND_ID_RE.test(r.findId) ? r.findId : mac.id;
  const host: PairedHost = {
    origin, deviceId: r.deviceId, token: r.token, label: mac.name, pairedAt: Date.now(),
    ...(addresses.length ? { addresses } : {}), link: { psk: r.psk, room: r.room },
    ...(r.stepUpMacId ? { stepUp: { macId: r.stepUpMacId } } : {}), find: { id },
  };
  // R5-4: kept first (the old entry stays), then the new link is opened once (the Mac ends the old pairing at that moment), and only then
  // the old entry goes. A failure at any step leaves a pairing that works: the old one until the new one has opened, then the new one.
  // R5-1: never by origin or Mac id: only the pairing the Mac proved it held.
  let hosts = await addHost(host, undefined, { sameOrigin: false });
  if (before && r.replaceProven && await probe(host, origin).catch(() => false)) {
    hosts = await dropPairing(before.deviceId);
    return { ok: true, host, hosts, replaced: before.deviceId };
  }
  return { ok: true, host, hosts };
}
