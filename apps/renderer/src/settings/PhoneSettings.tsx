import { CircleAlert, Copy, Ellipsis, Smartphone, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PHONE_ENTRY, PHONE_REMOTE, UNITS } from '#config';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_LINK, linkSecretOf } from '@idx/protocol/config-phone-link';
import { PHONE_FIND, findPairingOn, plainPhoneName } from '@idx/protocol/config-phone-find';
import { pairedPhoneName } from '@idx/protocol/config-phone-native';
import type { PhoneAlertKind, PhoneAlerts, PhoneDevice, PhonePairing, PhoneRemoteStatus } from '@idx/protocol/schemas';
import { preload } from '../host/preload';
import { formatAge } from '../lib/format';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Button, Dialog, DialogFooter, DropdownMenu, IconButton, Input, Switch, toast, Tooltip } from '../ui';
import { PlacedLabs } from './LabsSettings';
import { PhoneAccessDefault } from './PhoneAccessDefault';
import { VoiceNotesCard } from './VoiceNotesCard';
import { Row } from './parts';
import { AdvancedFold, Section, SettingRow } from './row';

const C = PHONE_REMOTE.copy;
const R = PHONE_RELAY.copy;
const AL = PHONE_REMOTE.push.copy;
const L = PHONE_LINK.copy;

/** ticket 1356: the one "Allow unencrypted home Wi-Fi" switch; a host without the field reads it from the two stored values. */
export function unencryptedHomeOn(s: Pick<PhoneRemoteStatus, 'lan' | 'plainHome' | 'unencryptedHome'>): boolean {
  return s.unencryptedHome ?? (s.lan && s.plainHome !== false);
}

/** Ticket 1347: the paired phones that cannot use (or would lose) home Wi-Fi while plain home Wi-Fi is off: every one not sealed. */
export function plainOffStops(s: Pick<PhoneRemoteStatus, 'devices'>): string[] {
  return s.devices.filter((d) => d.sealed !== true).map((d) => plainPhoneName(d.name));
}

function viaWord(via: 'tailscale' | 'lan' | 'away' | 'relay'): string {
  if (via === 'relay') return R.via;
  if (via === 'tailscale') return C.viaTailscale;
  if (via === 'away') return C.viaAway;
  return C.viaLan;
}

const copy = (text: string): void => {
  void navigator.clipboard?.writeText(text).then(() => toast({ title: C.copied }), () => toast({ title: C.copyFailed, tone: 'error' }));
};

/** The pairing QR: one SVG path of dark modules on a light quiet zone, in both themes (`--qr-ink` / `--qr-paper`). */
export function PairingQr({ matrix, label }: { matrix: boolean[][]; label: string }) {
  const size = matrix.length;
  const quiet = 4;
  const d = useMemo(() => {
    let out = '';
    matrix.forEach((row, y) => row.forEach((on, x) => { if (on) out += `M${x + quiet} ${y + quiet}h1v1h-1z`; }));
    return out;
  }, [matrix]);
  return (
    <svg role="img" aria-label={label} data-testid="phone-qr" viewBox={`0 0 ${size + quiet * 2} ${size + quiet * 2}`}
      className="size-phone-qr rounded-md bg-[var(--qr-paper)]" shapeRendering="crispEdges">
      <path d={d} className="fill-[var(--qr-ink)]" />
    </svg>
  );
}

function alertLine(d: PhoneDevice): string {
  const a = d.alerts;
  if (!a) return AL.notSubscribed;
  if (a.problem === 'gone') return AL.gone;
  if (typeof a.problem === 'number') return AL.failed(a.problem);
  if (!a.subscribed) return AL.notSubscribed;
  return a.lastSentAt ? `${AL.subscribed} ${AL.lastSent} ${formatAge(Date.now() - a.lastSentAt)}.` : AL.subscribed;
}

/**
 * ticket 624 S2: one phone's alerts: on/off, each kind, Reset (only while something differs from the default) and a test alert.
 * The phone itself turns alerts on (its permission); here they can be switched off per phone and per kind.
 */
function PhoneAlertsRows({ device, onChange }: { device: PhoneDevice; onChange: (a: PhoneAlerts) => void }) {
  const client = useClient();
  const [busy, setBusy] = useState(false);
  const a = device.alerts;
  if (!a) return null;
  const set = async (patch: { enabled?: boolean; kinds?: Partial<Record<PhoneAlertKind, boolean>>; reset?: true }) => {
    setBusy(true);
    try { onChange(await client.call('phone.alerts.set', { deviceId: device.id, ...patch })); } catch (e) { toast({ title: AL.title, description: errorMessage(e), tone: 'error' }); }
    setBusy(false);
  };
  const test = async () => {
    setBusy(true);
    try {
      const r = await client.call('phone.alerts.test', { deviceId: device.id });
      toast(r.sent ? { title: PHONE_REMOTE.app.alertsTestSent } : { title: AL.title, description: r.status ? AL.failed(r.status) : AL.notSubscribed, tone: 'warning' });
    } catch (e) { toast({ title: AL.title, description: errorMessage(e), tone: 'error' }); }
    setBusy(false);
  };
  return (
    <div className="flex flex-col pl-4" data-testid="phone-alerts" data-device={device.id}>
      <Row compact label={AL.enabled} description={alertLine(device)}>
        <div className="flex items-center gap-2">
          {a.custom ? <Button size="xs" variant="secondary" disabled={busy} data-testid="phone-alerts-reset" onClick={() => void set({ reset: true })}>{AL.reset}</Button> : null}
          {a.subscribed ? <Button size="xs" variant="secondary" disabled={busy} data-testid="phone-alerts-test" onClick={() => void test()}>{PHONE_REMOTE.app.alertsTest}</Button> : null}
          <Switch aria-label={`${AL.enabled}: ${device.name}`} checked={a.enabled} disabled={busy} onChange={(e) => void set({ enabled: e.target.checked })} />
        </div>
      </Row>
      {a.enabled ? PHONE_REMOTE.push.kinds.map((k) => (
        <Row key={k} compact label={AL.kindLabel[k]}>
          <Switch aria-label={`${AL.kindLabel[k]}: ${device.name}`} data-testid={`phone-alerts-${k}`} checked={a.kinds[k]} disabled={busy} onChange={(e) => void set({ kinds: { [k]: e.target.checked } })} />
        </Row>
      )) : null}
    </div>
  );
}

function tailscaleLine(s: PhoneRemoteStatus): string {
  if (!s.tailscale.installed) return C.tailscaleMissing;
  if (!s.tailscale.running) return C.tailscaleStopped;
  if (s.tailscale.serving !== true) return C.tailscaleNeedsServe(s.tailscale.dnsName ?? '');
  return C.tailscaleReady(s.tailscale.dnsName ?? '');
}

/**
 * ticket 624 Settings ▸ Phone, ordered for someone who just wants it to work (ticket 1356): phone access on/off with the first QR while no phone
 * is paired, the paired phones with Remove (takes effect at once), "Run without asking from the phone" (ticket 1335, on by default), the phones
 * turned away, New chats and voice notes; then ONE Advanced fold: "Allow unencrypted home Wi-Fi", the away address, the relay, the QR for
 * another phone and the Tailscale steps.
 */
export function PhoneSettings() {
  const client = useClient();
  const loaded = useAsync(() => client.call('phone.status', {}), []);
  const [status, setStatus] = useState<PhoneRemoteStatus | null>(null);
  const [pairing, setPairing] = useState<PhonePairing | null>(null);
  const [pairVia, setPairVia] = useState<'tailscale' | 'lan' | 'away' | 'relay' | null>(null);
  /** ticket 1362: the typed code and address, behind "Can't scan?". */
  const [typed, setTyped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [unpairAll, setUnpairAll] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [autoShown, setAutoShown] = useState(false);
  const pairSeq = useRef(0);
  const s = status ?? loaded.data;

  useEffect(() => client.on('phone.changed', (next) => {
    setStatus((prev) => {
      // A phone just paired and connected: the code is used up, so the QR goes away (ticket 1365: not while it still waits for the phone).
      if (prev && next.devices.filter((d) => d.seenThisRun).length > prev.devices.filter((d) => d.seenThisRun).length) { setPairing(null); setPairVia(null); }
      return next;
    });
  }), [client]);
  // A phone.changed (or configure) that arrived first is newer than this load. Filling only while nothing else has spoken keeps the late status from wiping it.
  useEffect(() => { if (loaded.data) setStatus((prev) => prev ?? loaded.data); }, [loaded.data]);
  // Review D-4: a code shown here lives only while it is on screen. Hidden (Hide, a phone paired, expired, phone access off), the page
  // closed, or the window gone: the Mac drops it at once, so a photo of a closed screen pairs nothing. A new one is made on return.
  const held = useRef(false);
  useEffect(() => {
    if (pairing) { held.current = true; return; }
    if (!held.current) return;
    held.current = false;
    void client.call('phone.cancelPairing', {}).catch(() => undefined);
  }, [pairing, client]);
  useEffect(() => {
    const drop = () => { if (held.current) { held.current = false; void client.call('phone.cancelPairing', {}).catch(() => undefined); } };
    const onVis = () => {
      if (document.visibilityState === 'hidden') { setPairing(null); setPairVia(null); drop(); }
      else setAutoShown(false);
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', drop);
    return () => { document.removeEventListener('visibilitychange', onVis); window.removeEventListener('pagehide', drop); drop(); };
  }, [client]);
  useEffect(() => {
    if (!pairing) return undefined;
    const t = setInterval(() => setNow(Date.now()), UNITS.secondMs);
    return () => clearInterval(t);
  }, [pairing]);
  useEffect(() => { if (pairing && now > pairing.expiresAt) setPairing(null); }, [pairing, now]);

  const configure = async (patch: { enabled?: boolean; bypassFromPhone?: boolean; unencryptedHome?: boolean; find?: boolean; findPair?: boolean }) => {
    setBusy(true);
    try {
      setStatus(await client.call('phone.configure', patch));
      if (patch.enabled === false || patch.unencryptedHome === false) { setPairing(null); setPairVia(null); }
    } catch (e) {
      toast({ title: C.section, description: errorMessage(e), tone: 'error' });
    }
    setBusy(false);
  };
  const [awayDraft, setAwayDraft] = useState<string | null>(null);
  const saveAway = async (value: string | null) => {
    setBusy(true);
    try {
      setStatus(await client.call('phone.configure', { away: value }));
      setAwayDraft(null);
      if (value === null) { setPairing(null); setPairVia(null); }
    } catch (e) {
      toast({ title: C.awayTitle, description: errorMessage(e), tone: 'warning' });
    }
    setBusy(false);
  };
  const [relayDraft, setRelayDraft] = useState<string | null>(null);
  const saveRelay = async (value: string | null) => {
    setBusy(true);
    try {
      setStatus(await client.call('phone.configure', { relay: value }));
      setRelayDraft(null);
      if (pairVia === 'relay') { setPairing(null); setPairVia(null); }
    } catch (e) {
      toast({ title: R.title, description: errorMessage(e), tone: 'warning' });
    }
    setBusy(false);
  };
  const pair = async (via: 'tailscale' | 'lan' | 'away' | 'relay') => {
    const mine = ++pairSeq.current;
    try {
      const next = await client.call('phone.startPairing', { via });
      if (mine !== pairSeq.current) return;
      setPairVia(via);
      setPairing(next);
      setNow(Date.now());
    } catch (e) {
      if (mine !== pairSeq.current) return;
      toast({ title: via === 'relay' ? R.title : C.pairTitle, description: errorMessage(e), tone: 'warning' });
    }
  };
  // ticket 1362: with phone access on and no phone paired yet, the QR shows at once (near the top), when the page opens (and again when
  // the window comes back, review D-4).
  useEffect(() => {
    if (!s || autoShown || document.visibilityState === 'hidden') return;
    // ticket 1365: old pairings are not the phone in your hand: the QR shows until a paired phone has connected since this Mac app started.
    if (pairing || !s.enabled || s.devices.some((d) => d.seenThisRun === true)) { setAutoShown(true); return; }
    // A listener still starting (or no address yet) waits for phone.changed; the QR follows when it can be shown.
    const ts = s.tailscale.running && s.tailscale.serving === true && Boolean(s.tailscale.dnsName);
    if (s.listening === 'off' || (!ts && s.lanUrls.length === 0 && (s.sealedUrls ?? []).length === 0)) return;
    setAutoShown(true);
    void pair(ts ? 'tailscale' : 'lan');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per visit, when the status first allows it
  }, [s, autoShown, pairing]);
  // ticket 1369: the Mac ended the code on screen (an iPhone app sent it unencrypted): while that QR is shown, a new one replaces it.
  const endedSeen = useRef<number | undefined>(undefined);
  useEffect(() => {
    const ended = s?.pairCodeEndedAt;
    if (ended === undefined || ended === endedSeen.current) return;
    const first = endedSeen.current === undefined && !pairing;
    endedSeen.current = ended;
    if (first || !pairing || !pairVia || pairVia === 'relay' || document.visibilityState === 'hidden') return;
    setPairing(null);
    void pair(pairVia);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reacts to the Mac's code-ended stamp only
  }, [s?.pairCodeEndedAt]);
  const confirmUnpair = async () => {
    try {
      setStatus(await client.call('phone.unpairAll', {}));
      setPairing(null);
      setPairVia(null);
    } catch (e) { toast({ title: R.unpairAll, description: errorMessage(e), tone: 'error' }); }
    setUnpairAll(false);
  };
  const [clearing, setClearing] = useState<string | null>(null);
  const clearIgnored = async (id: string) => {
    setClearing(id);
    try { setStatus(await client.call('phone.find.clear', { id })); } catch (e) { toast({ title: PHONE_FIND.copy.ignoredTitle, description: errorMessage(e), tone: 'error' }); }
    setClearing(null);
  };
  const revoke = async () => {
    if (!removing) return;
    try { setStatus(await client.call('phone.revoke', { deviceId: removing.id })); } catch (e) { toast({ title: C.revoke, description: errorMessage(e), tone: 'error' }); }
    setRemoving(null);
  };

  if (!s) {
    return (
      <div className="flex flex-col gap-8" data-testid="phone-settings">
        <Section name="Phone access" title={C.enable}><SettingRow label={C.enable} help={loaded.error ?? C.enableHelp} /></Section>
        <Section name="New chats" title="New chats"><PhoneAccessDefault /></Section>
      </div>
    );
  }
  // ticket 1364: the encrypted listener counts as listening on this Wi-Fi; a port taken by another app is said with the one in use.
  const homeUrls = s.lanUrls.length > 0 ? s.lanUrls : (s.sealedUrls ?? []);
  const listeningLine = s.error ?? [
    s.listening === 'lan' ? C.listeningLan(s.port) : s.listening === 'loopback' && s.sealedPort !== undefined ? C.listeningWifi(s.sealedPort) : s.listening === 'loopback' ? C.listeningLoopback(s.port) : C.notListening,
    s.wantedPort !== undefined && s.listening !== 'off' ? C.portMoved(s.wantedPort, s.port) : null,
  ].filter(Boolean).join(' ');
  const tailscaleReady = s.tailscale.running && s.tailscale.serving === true && Boolean(s.tailscale.dnsName);
  // ticket 1344: a pairing code can be shown whenever phone access is on, so a second phone (or the other iPhone app) can be added.
  const offerPair = s.enabled;
  const pairLabel = s.devices.length > 0 ? C.pairAnother : C.pairTitle;
  const canPair = s.listening !== 'off' && (tailscaleReady || homeUrls.length > 0);
  // ticket 1364: why there is no QR yet, naming only controls on screen in this state (never "above", never a folded-away switch).
  const noPairHelp = s.error ?? (s.findOn === false ? C.pairNeedsFind : C.pairNeedsAddress);
  // ticket 1362: a QR on the encrypted listener works only in the iPhone app (no address to open, no plain page), so it says so.
  const sealedOnlyQr = !tailscaleReady && s.lanUrls.length === 0 && (s.sealedUrls ?? []).length > 0;
  const minutesLeft = pairing ? Math.max(0, Math.ceil((pairing.expiresAt - now) / UNITS.minuteMs)) : 0;
  const pairOff = async () => {
    setBusy(true);
    try {
      // Turned on here, in the form this page shows: encrypted, on this Wi-Fi (finding included; Advanced has its off-switch).
      const next = await client.call('phone.configure', { enabled: true, find: true });
      setStatus(next);
      const via = next.tailscale.running && next.tailscale.dnsName ? 'tailscale' : next.lanUrls.length > 0 || (next.sealedUrls ?? []).length > 0 ? 'lan' : null;
      if (via && next.listening !== 'off') {
        setPairVia(via);
        setPairing(await client.call('phone.startPairing', { via }));
      }
    } catch (e) {
      toast({ title: C.pairTitle, description: errorMessage(e), tone: 'warning' });
    }
    setBusy(false);
  };

  const unencrypted = unencryptedHomeOn(s);
  const stops = plainOffStops(s);
  // ticket 1356: a new phone pairs by QR (the default), so the QR stays at the top. Only where the owner let a new phone pair by finding
  // (and a phone is already paired, none needing to pair again) does it move into Advanced: another phone uses its own Connect.
  const pairAtTop = !(findPairingOn() && s.findPair === true) || s.devices.length === 0 || s.devices.some((d) => d.pairAgain === true);
  const awayPairRow = offerPair && s.awayAddress && !canPair ? (
    <SettingRow label={pairLabel} help={C.pairScan}
      below={pairVia === 'away' && pairing ? (
        <div className="flex flex-wrap items-center gap-4" data-testid="phone-pairing">
          <PairingQr matrix={pairing.qr} label={C.pairTitle} />
          <div className="flex min-w-0 flex-col gap-2">
            <PairCode code={pairing.code} />
            {pairing.url.startsWith(PHONE_RELAY.scheme) ? null : <Tooltip bare label={pairing.url}><p className="text-2xs break-all text-muted-foreground">{pairing.url.replace(/^https?:\/\//, '')}</p></Tooltip>}
            <p className="text-xs text-muted-foreground">{C.pairExpires(minutesLeft)}</p>
          </div>
        </div>
      ) : undefined}>
      <Button size="sm" variant="primary" data-testid="phone-pair-away" onClick={() => void pair('away')}>{C.pairViaAway}</Button>
    </SettingRow>
  ) : null;
  const pairRow = offerPair ? (
    <SettingRow label={pairLabel} help={canPair ? (sealedOnlyQr ? PHONE_ENTRY.scan : C.pairScan) : noPairHelp}
      below={(s.pairingLocked && !pairing) || ((pairVia === 'lan' || pairVia === 'tailscale') && pairing) ? (
        <>
          {s.pairingLocked && !pairing ? <p role="alert" data-testid="phone-pair-locked" className="type-meta text-danger-text"><CircleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{C.pairLocked}</p> : null}
          {(pairVia === 'lan' || pairVia === 'tailscale') && pairing ? (
            <div className="flex flex-wrap items-center gap-4" data-testid="phone-pairing">
              <PairingQr matrix={pairing.qr} label={C.pairTitle} />
              <div className="flex min-w-0 flex-col gap-2">
                {/* ticket 1362: no typed code up front. A QR on the encrypted listener cannot be typed at all (its secret is only in the QR), so
                    it has no code to show; a plain or Tailscale QR keeps the code and the address for the web phone behind "Can't scan?". */}
                {sealedOnlyQr ? null : (
                  <>
                    <Button size="xs" variant="quiet" aria-expanded={typed} data-testid="phone-cant-scan" onClick={() => setTyped(!typed)}>{C.cantScan}</Button>
                    {typed ? <PairCode code={pairing.code} /> : null}
                  </>
                )}
                {/* ticket 1362: a QR with the sealed secret pairs encrypted, so only a plain one gets the warning; an encrypted-listener QR has no address to open. */}
                {pairing.url.startsWith('http://') && !(pairing.scan && linkSecretOf(pairing.scan)) ? <p className="text-xs text-muted-foreground" data-testid="phone-pair-plain"><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{C.pairPlainHttp}</p> : null}
                {pairing.url.startsWith(PHONE_RELAY.scheme) || sealedOnlyQr || !typed ? null : <Tooltip bare label={pairing.url}><p className="text-2xs break-all text-muted-foreground">{pairing.url.replace(/^https?:\/\//, '')}</p></Tooltip>}
                <p className="text-xs text-muted-foreground">{C.pairExpires(minutesLeft)}</p>
              </div>
            </div>
          ) : null}
        </>
      ) : undefined}>
      {/* ticket 1362: while the QR is on screen the button hides it (it never offers to show what is already shown). */}
      {(pairVia === 'lan' || pairVia === 'tailscale') && pairing
        ? <Button size="sm" variant="secondary" data-testid="phone-pair-hide" onClick={() => { setPairing(null); setPairVia(null); setTyped(false); }}>{C.pairHide}</Button>
        : <Button size="sm" variant="primary" disabled={!canPair} data-testid={tailscaleReady ? 'phone-pair-tailscale' : 'phone-pair-lan'} onClick={() => void pair(tailscaleReady ? 'tailscale' : 'lan')}>{tailscaleReady ? C.pairViaTailscale : C.pairViaLan}</Button>}
    </SettingRow>
  ) : null;
  const tailscaleRows = s.tailscale.serving ? 1 : 2;
  const advancedCount = 1 + (s.findOn === undefined ? 0 : 1) + (findPairingOn() && s.findPair !== undefined ? 1 : 0) + 2 + 1 + (awayPairRow && !pairAtTop ? 1 : 0) + (pairRow && !pairAtTop ? 1 : 0) + tailscaleRows;

  return (
    <div className="flex flex-col gap-8" data-testid="phone-settings">
      <Section name="Phone access" title={C.enable}>
        {!s.enabled ? (
          <SettingRow label={C.pairTitle} help={C.pairWhenOff}>
            <Button size="sm" variant="secondary" data-testid="phone-pair-off" disabled={busy} onClick={() => void pairOff()}>{C.pairButton}</Button>
          </SettingRow>
        ) : (
          <>
            {/* ticket 1259 (pages): the group is "Phone access"; its first row says what is happening, not the group's name again. */}
            {/* ticket 1362: a status, not a setup step: on, and how (encrypted unless the owner allowed the plain path). */}
            <SettingRow label={unencrypted ? C.onPlain : C.onEncrypted} help={listeningLine}>
              <Button size="sm" variant="secondary" data-testid="phone-turn-off" disabled={busy} onClick={() => void configure({ enabled: false })}>{C.turnOff}</Button>
            </SettingRow>
            {pairAtTop ? <>{awayPairRow}{pairRow}</> : null}
          </>
        )}
      </Section>

      <Section name="Paired phones" title={C.devicesTitle} {...(s.devices.length > 0 ? { more: AL.help } : {})}>
        {s.pairRefusal ? <SettingRow label={PHONE_ENTRY.refused(s.pairRefusal.reason, s.pairRefusal.count)} data-testid="phone-refused" /> : null}
        {s.devices.length === 0 ? <SettingRow label={C.noDevices} /> : s.devices.map((d) => (
          <div key={d.id} data-device-row={d.id} className="border-b border-border/70 last:border-b-0">
            <SettingRow label={pairedPhoneName(plainPhoneName(d.name), d.device)}
              legacyHelp={`${C.pairedAt} ${formatAge(Date.now() - d.pairedAt)} · ${C.lastSeen} ${d.lastSeenAt ? formatAge(Date.now() - d.lastSeenAt) : C.never}${d.lastVia ? ` · ${viaWord(d.lastVia)}` : ''}`}
              below={(
                <>
                  {d.compat ? (
                    <p className="pb-2 text-xs text-muted-foreground" data-testid="phone-compat">
                      <span className="font-medium text-foreground">{(d.compat === 'phone-old' ? PHONE_COMPAT.copy.phoneOld : PHONE_COMPAT.copy.macBehind).title}.</span>{' '}
                      {d.compat === 'phone-old' ? PHONE_COMPAT.copy.phoneOld.body(d.appVersion ?? '') : PHONE_COMPAT.copy.macBehind.body}
                    </p>
                  ) : null}
                  {d.pairAgain && homeUrls.length > 0 ? (
                    <p className="flex items-center gap-2 pb-2 text-xs text-muted-foreground" data-testid="phone-pair-again">
                      {PHONE_LINK.copy.pairAgain}
                      <Button size="xs" variant="secondary" onClick={() => void pair('lan')}>{C.pairViaLan}</Button>
                    </p>
                  ) : null}
                  {d.pending ? <p className="pb-2 text-xs text-muted-foreground" data-testid="phone-pending">{PHONE_ENTRY.pending}</p> : null}
                  {d.cannotConnect ? <p className="pb-2 text-xs text-muted-foreground" data-testid="phone-cannot-connect">{PHONE_ENTRY.cannotConnect}</p> : null}
                  {d.replacedAt !== undefined ? (
                    <p className="pb-2 text-xs text-muted-foreground" data-testid="phone-replaced">
                      {PHONE_LINK.copy.replaced(new Date(d.replacedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }))}
                    </p>
                  ) : null}
                  <PhoneAlertsRows device={d} onChange={(a) => setStatus((prev) => (prev ? { ...prev, devices: prev.devices.map((x) => (x.id === d.id ? { ...x, alerts: { subscribed: a.subscribed, channels: a.channels, enabled: a.enabled, kinds: a.kinds, custom: a.custom, ...(a.problem !== undefined ? { problem: a.problem } : {}), ...(a.lastSentAt !== undefined ? { lastSentAt: a.lastSentAt } : {}) } } : x)) } : prev))} />
                </>
              )}>
              {d.connected > 0 ? <Smartphone aria-label={C.connected} className="size-icon text-ok" /> : null}
              <DropdownMenu label={`${plainPhoneName(d.name)} menu`} align="end"
                entries={[{ kind: 'item', id: 'revoke', label: C.revoke, destructive: true, onSelect: () => setRemoving({ id: d.id, name: plainPhoneName(d.name) }) }]}
                trigger={(p) => <IconButton {...p} label={`${plainPhoneName(d.name)}: more`} size="xs" variant="quiet" data-testid="phone-device-menu"><Ellipsis aria-hidden /></IconButton>} />
            </SettingRow>
          </div>
        ))}
      </Section>

      {s.enabled ? (
        <Section name="Run without asking" heading={false}>
          {/* ticket 1335 (finding 5): on by default (absent = on); off means only this Mac can turn on Run without asking. */}
          <SettingRow label={C.bypassFromPhone} help={C.bypassFromPhoneHelp}>
            <Switch aria-label={C.bypassFromPhone} data-testid="phone-bypass-from-phone" checked={s.bypassFromPhone !== false} disabled={busy} onChange={(e) => void configure({ bypassFromPhone: e.target.checked })} />
          </SettingRow>
        </Section>
      ) : null}

      {/* ticket 1356: phones turned away three times from the Wi-Fi prompt; Clear lets one ask again. */}
      {findPairingOn() && s.findIgnored && s.findIgnored.length > 0 ? (
        <Section name="Turned away" title={PHONE_FIND.copy.ignoredTitle} more={PHONE_FIND.copy.ignoredHelp}>
          {s.findIgnored.map((p) => (
            <SettingRow key={p.id} label={plainPhoneName(p.name)} help={`${new Date(p.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.`}
              attrs={{ 'data-find-ignored': p.id }}>
              <Button size="sm" variant="secondary" data-testid="phone-find-clear" aria-label={`${PHONE_FIND.copy.clear} ${plainPhoneName(p.name)}`} disabled={clearing !== null}
                onClick={() => void clearIgnored(p.id)}>{PHONE_FIND.copy.clear}</Button>
            </SettingRow>
          ))}
        </Section>
      ) : null}

      <Section name="New chats" title="New chats">
        <PhoneAccessDefault />
      </Section>

      {/* ticket 1247: voice notes from the phone (engine, AssemblyAI key, whisper.cpp model). */}
      <VoiceNotesCard />
      <PlacedLabs home="phone" name="From the phone" />

      {s.enabled ? (
        <AdvancedFold count={advancedCount}>
          {/* ticket 1356: ONE switch for the plain path (was "Also allow home Wi-Fi" and "Plain home Wi-Fi"). Sealed home Wi-Fi and finding the
              Mac follow phone access and need no switch. */}
          <Section name="Home Wi-Fi" title={PHONE_FIND.copy.homeTitle}>
            {/* ticket 1362: finding follows phone access; this is its one off-switch (on by default). A host without the field shows none. */}
            {s.findOn === undefined ? null : (
              <SettingRow label={PHONE_FIND.copy.findSwitch} help={PHONE_FIND.copy.findSwitchHelp}>
                <Switch aria-label={PHONE_FIND.copy.findSwitch} data-testid="phone-find-switch" checked={s.findOn} disabled={busy} onChange={(e) => void configure({ find: e.target.checked })} />
              </SettingRow>
            )}
            <SettingRow label={PHONE_FIND.copy.unencrypted} help={PHONE_FIND.copy.unencryptedHelp}
              below={stops.length > 0 ? <p className="type-meta text-muted-foreground" data-testid="phone-plain-stops">{L.plainOffStops(stops.join(', '))}</p> : undefined}>
              <Switch aria-label={PHONE_FIND.copy.unencrypted} data-testid="phone-unencrypted-home" checked={unencrypted} disabled={busy} onChange={(e) => void configure({ unencryptedHome: e.target.checked })} />
            </SettingRow>
            {/* ticket 1356: a NEW phone pairs by QR unless the owner turns this on (round-5 review R5-2); paired phones find the Mac anyway. */}
            {!findPairingOn() || s.findPair === undefined ? null : (
              <SettingRow label={PHONE_FIND.copy.pairSwitch} help={PHONE_FIND.copy.pairSwitchHelp}>
                <Switch aria-label={PHONE_FIND.copy.pairSwitch} data-testid="phone-find-pair-switch" checked={s.findPair} disabled={busy} onChange={(e) => void configure({ findPair: e.target.checked })} />
              </SettingRow>
            )}
          </Section>
          <Section name="Away from home" title={PHONE_FIND.copy.awayTitle}>
            <SettingRow label={C.awayTitle} help={C.awayHelp}>
              <div className="flex min-w-0 items-center gap-2">
                <Input size="sm" data-testid="phone-away-input" aria-label={C.awayTitle} placeholder={C.awayPlaceholder} value={awayDraft ?? s.awayAddress ?? ''} disabled={busy}
                  onChange={(e) => setAwayDraft(e.target.value)} />
                <Button size="sm" variant="secondary" data-testid="phone-away-save" disabled={busy || awayDraft === null || awayDraft.trim() === (s.awayAddress ?? '')} onClick={() => void saveAway(awayDraft?.trim() || null)}>{C.awaySave}</Button>
                {s.awayAddress ? <Button size="sm" variant="quiet" data-testid="phone-away-clear" disabled={busy} onClick={() => void saveAway(null)}>{C.awayClear}</Button> : null}
              </div>
            </SettingRow>
            {pairAtTop ? null : awayPairRow}
            <SettingRow label={R.title} help={R.help}
              below={<p data-testid="phone-relay-status" className="type-meta text-muted-foreground">{R.state[s.relayState ?? 'off']}</p>}>
              <div className="flex min-w-0 items-center gap-2">
                <Input size="sm" data-testid="phone-relay-input" aria-label={R.title} placeholder={R.placeholder} value={relayDraft ?? s.relayAddress ?? ''} disabled={busy}
                  onChange={(e) => setRelayDraft(e.target.value)} />
                <Button size="sm" variant="secondary" data-testid="phone-relay-save" disabled={busy || relayDraft === null || relayDraft.trim() === (s.relayAddress ?? '')} onClick={() => void saveRelay(relayDraft?.trim() || null)}>{R.save}</Button>
                {s.relayAddress ? <Button size="sm" variant="quiet" data-testid="phone-relay-clear" disabled={busy} onClick={() => void saveRelay(null)}>{R.clear}</Button> : null}
              </div>
            </SettingRow>
            <SettingRow label={R.pairButton} help={s.relayAddress ? R.pairHelp : R.needsAddress}
              below={pairVia === 'relay' && pairing ? (
                <div className="flex flex-wrap items-center gap-4" data-testid="phone-pairing">
                  <PairingQr matrix={pairing.qr} label={R.pairButton} />
                  <div className="flex min-w-0 flex-col gap-2">
                    <PairCode code={pairing.code} />
                    <p className="text-2xs text-muted-foreground">{s.relayAddress}</p>
                    <p className="text-xs text-muted-foreground">{C.pairExpires(minutesLeft)}</p>
                  </div>
                </div>
              ) : undefined}>
              <Button size="sm" variant="primary" data-testid="phone-pair-relay" disabled={busy || !s.relayAddress || s.listening === 'off'} onClick={() => void pair('relay')}>{R.pairButton}</Button>
              {s.relayAddress ? <Button size="sm" variant="secondary" data-testid="phone-unpair-all" disabled={busy} onClick={() => setUnpairAll(true)}>{R.unpairAll}</Button> : null}
            </SettingRow>
          </Section>
          {pairAtTop || !pairRow ? null : <Section name="Another phone" heading={false}>{pairRow}</Section>}
          {/* One "Tailscale (recommended)": the row's label, no section heading repeating it. */}
          <Section name="Tailscale setup" heading={false}>
            <SettingRow label={C.tailscaleTitle} legacyHelp={`${C.tailscaleWhy} ${tailscaleLine(s)}`}>
              {!s.tailscale.installed ? <Tooltip label={PHONE_REMOTE.tailscale.downloadUrl}><Button size="sm" variant="secondary" onClick={() => void preload().openExternal(PHONE_REMOTE.tailscale.downloadUrl)}>Get Tailscale</Button></Tooltip> : null}
            </SettingRow>
            {s.tailscale.serving ? null : (
              <SettingRow label={C.copyCommand}
                below={(
                  <div className="flex flex-col gap-2">
                    <code data-testid="phone-serve-command" className="min-w-0 overflow-x-auto rounded-md bg-muted px-2 py-1 type-code whitespace-nowrap">{s.tailscale.serveCommand}</code>
                    <ol className="list-decimal space-y-1 pl-5 type-meta text-muted-foreground">
                      {C.tailscaleSteps.map((step) => <li key={step}>{step}</li>)}
                    </ol>
                  </div>
                )}>
                <Button size="sm" variant="secondary" onClick={() => copy(s.tailscale.serveCommand)}><Copy aria-hidden className="size-icon" />{C.copyCommand}</Button>
              </SettingRow>
            )}
          </Section>
        </AdvancedFold>
      ) : null}

      <Dialog open={removing !== null} onOpenChange={(o) => { if (!o) setRemoving(null); }} title={`${C.revoke} ${removing?.name ?? ''}`} description={C.revokeConfirm} severity="danger">
        <DialogFooter>
          <Button variant="primary" data-dialog-cancel onClick={() => setRemoving(null)}>{C.keep}</Button>
          <Button variant="secondary" data-testid="phone-revoke-confirm" onClick={() => void revoke()}>{C.revoke}</Button>
        </DialogFooter>
      </Dialog>
      <Dialog open={unpairAll} onOpenChange={(o) => { if (!o) setUnpairAll(false); }} title={R.unpairAll} description={R.unpairConfirm} severity="danger">
        <DialogFooter>
          <Button variant="primary" data-dialog-cancel onClick={() => setUnpairAll(false)}>{R.keep}</Button>
          <Button variant="secondary" data-testid="phone-unpair-all-confirm" onClick={() => void confirmUnpair()}>{R.unpairAll}</Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}

/** The pairing code, in two groups of four. One place, so its spacing is set once. */
function PairCode({ code }: { code: string }) {
  return <p className="type-stat font-mono tracking-widest" data-testid="phone-pair-code">{code.slice(0, 4)} {code.slice(4)}</p>;
}
