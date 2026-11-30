import { PHONE_REMOTE } from '@idx/protocol/config';
import {
  PHONE_COMPAT, compareVersions, featureOfMethod, isVersionString, legacyFeatures, protocolsCompatible, type PhoneFeatureId, type ProtocolRange,
} from '@idx/protocol/config-compat';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';

/**
 * IDX-746: what this phone knows about the Mac it is talking to, and whether the two can work together.
 *  - `hello`: the Mac answered `host.hello` (IDX 0.1.60+).
 *  - `version`: an older Mac answered `host.version`; its features come from the frozen table (`legacyFeatures`).
 *  - `unknown`: the Mac answered neither; only the chat basics are assumed and nothing is blocked.
 */
export type NegotiationSource = 'hello' | 'version' | 'unknown';
/** `ok`, `mac-too-old` (the Mac's protocol is below ours), or `app-too-old` (this app is below the Mac's minimum, or the Mac moved past our protocol). */
export type Verdict = 'ok' | 'mac-too-old' | 'app-too-old';

export interface AppIdentity { client: 'native' | 'web'; appVersion: string; build?: string | undefined; /** IDX-1373: what the phone is, shown on the Mac. */ device?: Record<string, unknown> | undefined }

export interface Negotiated {
  source: NegotiationSource;
  hostVersion: string | null;
  protocol: ProtocolRange;
  features: ReadonlySet<string>;
  phoneMin: string | null;
  phoneLatest: string | null;
  verdict: Verdict;
  /** IDX-1344: the Mac's current addresses from `host.hello` (absent from an older Mac). Not checked here: the app cleans them. */
  addresses?: readonly string[];
}

export type CallFn = (method: 'host.hello' | 'host.version', params: unknown) => Promise<unknown>;

const OUR_FEATURES = PHONE_COMPAT.features.map((f) => f.id);

function verdictOf(hostProtocol: ProtocolRange, phoneMin: string | null, appVersion: string): Verdict {
  if (!protocolsCompatible(PHONE_COMPAT.protocol, hostProtocol)) return hostProtocol.current < PHONE_COMPAT.protocol.min ? 'mac-too-old' : 'app-too-old';
  if (phoneMin && isVersionString(appVersion) && compareVersions(appVersion, phoneMin) < 0) return 'app-too-old';
  return 'ok';
}

const asRange = (v: unknown): ProtocolRange | null => {
  const r = v as { current?: unknown; min?: unknown } | null;
  return r && Number.isInteger(r.current) && Number.isInteger(r.min) ? { current: r.current as number, min: r.min as number } : null;
};
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const orNull = (v: unknown): string | null => (isVersionString(v) ? v : null);

/**
 * The handshake, run once per (re)connect, before the first screen call. `host.hello` first; a Mac that refuses it (any IDX before
 * 0.1.60 answers Forbidden, not in its phone list) falls back to `host.version`, then to the frozen table. A dropped socket or a
 * timeout is not "old": it throws, so the caller reconnects.
 */
export async function negotiate(call: CallFn, app: AppIdentity): Promise<Negotiated> {
  try {
    const r = (await call('host.hello', { client: app.client, appVersion: app.appVersion, ...(app.build ? { build: app.build } : {}), ...(app.device ? { device: app.device } : {}), protocol: { ...PHONE_COMPAT.protocol }, features: OUR_FEATURES })) as Record<string, unknown> | null;
    const protocol = asRange(r?.protocol);
    if (r && protocol && typeof r.hostVersion === 'string') {
      const phoneMin = orNull(r.phoneMin);
      return {
        source: 'hello', hostVersion: isVersionString(r.hostVersion) ? r.hostVersion : null, protocol, features: new Set(strings(r.features)),
        phoneMin, phoneLatest: orNull(r.phoneLatest), verdict: verdictOf(protocol, phoneMin, app.appVersion),
        ...(Array.isArray(r.addresses) ? { addresses: strings(r.addresses) } : {}),
      };
    }
  } catch (err) {
    if (err instanceof RpcError && (err.code === RpcErrorCode.Closed || err.code === RpcErrorCode.Timeout)) throw err;
    // Forbidden / MethodNotFound / InvalidResult: an older Mac. Fall through to `host.version`.
  }
  try {
    const r = (await call('host.version', {})) as { version?: unknown; protocol?: unknown } | null;
    const hostVersion = orNull(r?.version);
    const proto = Number.isInteger(r?.protocol) ? (r!.protocol as number) : PHONE_COMPAT.protocol.current;
    const protocol = { current: proto, min: proto };
    return {
      source: 'version', hostVersion, protocol, features: new Set(hostVersion ? legacyFeatures(hostVersion) : ['chat.core']),
      phoneMin: null, phoneLatest: null, verdict: verdictOf(protocol, null, app.appVersion),
    };
  } catch (err) {
    if (err instanceof RpcError && (err.code === RpcErrorCode.Closed || err.code === RpcErrorCode.Timeout)) throw err;
  }
  return { source: 'unknown', hostVersion: null, protocol: { ...PHONE_COMPAT.protocol }, features: new Set(['chat.core']), phoneMin: null, phoneLatest: null, verdict: 'ok' };
}

/** Does this Mac have the feature? Before the handshake finished (`null`) everything is allowed, as before IDX-746. */
export const has = (n: Negotiated | null, feature: PhoneFeatureId): boolean => n === null || n.features.has(feature);

/** The error a call to a method this Mac lacks gets, before anything is sent. `null` = go ahead. */
export function notSupported(n: Negotiated | null, method: string): RpcError | null {
  if (n === null) return null;
  const f = featureOfMethod(method);
  if (!f || n.features.has(f.id)) return null;
  return new RpcError(PHONE_COMPAT.notSupportedCode, PHONE_COMPAT.copy.notSupported(f.id, f.since), { feature: f.id, since: f.since });
}

/** What `GET /api/info` told us (or why it did not). `legacy` = a Mac from before the probe existed. */
export type Probe =
  | { kind: 'info'; hostVersion: string; protocol: ProtocolRange; compatible: boolean; nativePairing: boolean }
  | { kind: 'legacy' }
  | { kind: 'unreachable' };

type FetchLike = (url: string, init: { signal: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;

/**
 * Asked before the code is sent, so a wrong-try is never spent on a Mac that cannot pair. A 401 with the pairing page (or any
 * non-JSON answer) is a Mac from before this release: `legacy`, and the old pairing path (with `pairOutcome`'s mapping) catches it.
 */
export async function probeHost(origin: string, fetcher: FetchLike): Promise<Probe> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), PHONE_REMOTE.limits.preAuthTimeoutMs);
  try {
    const res = await fetcher(`${origin}${PHONE_COMPAT.infoPath}`, { signal: abort.signal });
    const body = (await res.json().catch(() => null)) as { app?: unknown; hostVersion?: unknown; protocol?: unknown; pairing?: { native?: unknown } } | null;
    const protocol = asRange(body?.protocol);
    if (res.status === PHONE_REMOTE.http.ok && body?.app === 'idx' && protocol && isVersionString(body.hostVersion)) {
      return { kind: 'info', hostVersion: body.hostVersion, protocol, compatible: protocolsCompatible(PHONE_COMPAT.protocol, protocol), nativePairing: body.pairing?.native === true };
    }
    return { kind: 'legacy' };
  } catch {
    return { kind: 'unreachable' };
  } finally {
    clearTimeout(timer);
  }
}
