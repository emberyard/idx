import { CircleAlert, Copy, Ellipsis, Smartphone, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { PHONE_REMOTE, UNITS } from '#config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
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
const AL = PHONE_REMOTE.push.copy;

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
 * ticket 624 Settings ▸ Phone: the switch (off by default), "Also allow home Wi-Fi", the Tailscale steps (read-only facts and the
 * one command to run), and the paired phones with Remove (takes effect at once). Pair a phone (QR + code) is offered only
 * while none are paired; Remove the last one and it comes back.
 */
export function PhoneSettings() {
  const client = useClient();
  const loaded = useAsync(() => client.call('phone.status', {}), []);
  const [status, setStatus] = useState<PhoneRemoteStatus | null>(null);
  const [pairing, setPairing] = useState<PhonePairing | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const s = status ?? loaded.data;

  useEffect(() => client.on('phone.changed', (next) => {
    setStatus((prev) => {
      // A phone just paired: the code is used up, so the QR goes away.
      if (prev && next.devices.length > prev.devices.length) setPairing(null);
      return next;
    });
  }), [client]);
  useEffect(() => { if (loaded.data) setStatus(loaded.data); }, [loaded.data]);
  useEffect(() => {
    if (!pairing) return undefined;
    const t = setInterval(() => setNow(Date.now()), UNITS.secondMs);
    return () => clearInterval(t);
  }, [pairing]);
  useEffect(() => { if (pairing && now > pairing.expiresAt) setPairing(null); }, [pairing, now]);

  const configure = async (patch: { enabled?: boolean; lan?: boolean }) => {
    setBusy(true);
    try {
      setStatus(await client.call('phone.configure', patch));
      if (patch.enabled === false || patch.lan === false) setPairing(null);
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
      if (value === null) setPairing(null);
    } catch (e) {
      toast({ title: C.awayTitle, description: errorMessage(e), tone: 'warning' });
    }
    setBusy(false);
  };
  const pair = async (via: 'tailscale' | 'lan' | 'away') => {
    try { setPairing(await client.call('phone.startPairing', { via })); setNow(Date.now()); } catch (e) { toast({ title: C.pairTitle, description: errorMessage(e), tone: 'warning' }); }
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
  const listeningLine = s.error ?? (s.listening === 'lan' ? C.listeningLan(s.port) : s.listening === 'loopback' ? C.listeningLoopback(s.port) : C.notListening);
  const tailscaleReady = s.tailscale.running && s.tailscale.serving === true && Boolean(s.tailscale.dnsName);
  // One place: the pairing code and QR exist only while the paired list is empty.
  const offerPair = s.enabled && s.devices.length === 0;
  const canPair = s.listening !== 'off' && (tailscaleReady || s.lanUrls.length > 0);
  const minutesLeft = pairing ? Math.max(0, Math.ceil((pairing.expiresAt - now) / UNITS.minuteMs)) : 0;
  const pairOff = async () => {
    setBusy(true);
    try {
      const next = await client.call('phone.configure', { enabled: true });
      setStatus(next);
      const via = next.tailscale.running && next.tailscale.dnsName ? 'tailscale' : next.lanUrls.length > 0 ? 'lan' : null;
      if (via && next.listening !== 'off') setPairing(await client.call('phone.startPairing', { via }));
    } catch (e) {
      toast({ title: C.pairTitle, description: errorMessage(e), tone: 'warning' });
    }
    setBusy(false);
  };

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
            <SettingRow label={C.onLabel} help={listeningLine}>
              <Button size="sm" variant="secondary" data-testid="phone-turn-off" disabled={busy} onClick={() => void configure({ enabled: false })}>Turn off phone access</Button>
            </SettingRow>
            <SettingRow label={C.lan} help={C.lanHelp}>
              <Switch aria-label={C.lan} checked={s.lan} disabled={busy} onChange={(e) => void configure({ lan: e.target.checked })} />
            </SettingRow>
            <SettingRow label={C.awayTitle} help={C.awayHelp}>
              <div className="flex min-w-0 items-center gap-2">
                <Input size="sm" data-testid="phone-away-input" aria-label={C.awayTitle} placeholder={C.awayPlaceholder} value={awayDraft ?? s.awayAddress ?? ''} disabled={busy}
                  onChange={(e) => setAwayDraft(e.target.value)} />
                <Button size="sm" variant="secondary" data-testid="phone-away-save" disabled={busy || awayDraft === null || awayDraft.trim() === (s.awayAddress ?? '')} onClick={() => void saveAway(awayDraft?.trim() || null)}>{C.awaySave}</Button>
                {s.awayAddress ? <Button size="sm" variant="quiet" data-testid="phone-away-clear" disabled={busy} onClick={() => void saveAway(null)}>{C.awayClear}</Button> : null}
              </div>
            </SettingRow>
            {offerPair && s.awayAddress && !canPair ? (
              <SettingRow label={C.pairTitle} help={C.pairScan}
                below={pairing ? (
                  <div className="flex flex-wrap items-center gap-4" data-testid="phone-pairing">
                    <PairingQr matrix={pairing.qr} label={C.pairTitle} />
                    <div className="flex min-w-0 flex-col gap-2">
                      <p className="type-stat font-mono tracking-widest" data-testid="phone-pair-code">{pairing.code.slice(0, 4)} {pairing.code.slice(4)}</p>
                      <p className="text-2xs break-all text-muted-foreground" title={pairing.url}>{pairing.url.replace(/^https?:\/\//, '')}</p>
                      <p className="text-xs text-muted-foreground">{C.pairExpires(minutesLeft)}</p>
                    </div>
                  </div>
                ) : undefined}>
                <Button size="sm" variant="primary" data-testid="phone-pair-away" onClick={() => void pair('away')}>{C.pairViaAway}</Button>
              </SettingRow>
            ) : null}
            {offerPair ? (
              <SettingRow label={C.pairTitle} help={canPair ? C.pairScan : C.pairNeedsAddress}
                below={s.pairingLocked && !pairing || pairing ? (
                  <>
                    {s.pairingLocked && !pairing ? <p role="alert" data-testid="phone-pair-locked" className="type-meta text-danger-text"><CircleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{C.pairLocked}</p> : null}
                    {pairing ? (
                      <div className="flex flex-wrap items-center gap-4" data-testid="phone-pairing">
                        <PairingQr matrix={pairing.qr} label={C.pairTitle} />
                        <div className="flex min-w-0 flex-col gap-2">
                          <p className="type-stat font-mono tracking-widest" data-testid="phone-pair-code">{pairing.code.slice(0, 4)} {pairing.code.slice(4)}</p>
                          {pairing.url.startsWith('http://') ? <p className="text-xs text-muted-foreground" data-testid="phone-pair-plain"><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{C.pairPlainHttp}</p> : null}
                          <p className="text-2xs break-all text-muted-foreground" title={pairing.url}>{pairing.url.replace(/^https?:\/\//, '')}</p>
                          <p className="text-xs text-muted-foreground">{C.pairExpires(minutesLeft)}</p>
                        </div>
                      </div>
                    ) : null}
                  </>
                ) : undefined}>
                <Button size="sm" variant="primary" disabled={!canPair} data-testid={tailscaleReady ? 'phone-pair-tailscale' : 'phone-pair-lan'} onClick={() => void pair(tailscaleReady ? 'tailscale' : 'lan')}>{tailscaleReady ? C.pairViaTailscale : C.pairViaLan}</Button>
              </SettingRow>
            ) : null}
          </>
        )}
      </Section>

      <Section name="Paired phones" title={C.devicesTitle} {...(s.devices.length > 0 ? { more: AL.help } : {})}>
        {s.devices.length === 0 ? <SettingRow label={C.noDevices} /> : s.devices.map((d) => (
          <div key={d.id} data-device-row={d.id} className="border-b border-border/70 last:border-b-0">
            <SettingRow label={d.name}
              legacyHelp={`${C.pairedAt} ${formatAge(Date.now() - d.pairedAt)} · ${C.lastSeen} ${d.lastSeenAt ? formatAge(Date.now() - d.lastSeenAt) : C.never}${d.lastVia ? ` · ${d.lastVia === 'tailscale' ? C.viaTailscale : d.lastVia === 'away' ? C.viaAway : C.viaLan}` : ''}`}
              below={(
                <>
                  {d.compat ? (
                    <p className="pb-2 text-xs text-muted-foreground" data-testid="phone-compat">
                      <span className="font-medium text-foreground">{(d.compat === 'phone-old' ? PHONE_COMPAT.copy.phoneOld : PHONE_COMPAT.copy.macBehind).title}.</span>{' '}
                      {d.compat === 'phone-old' ? PHONE_COMPAT.copy.phoneOld.body(d.appVersion ?? '') : PHONE_COMPAT.copy.macBehind.body}
                    </p>
                  ) : null}
                  <PhoneAlertsRows device={d} onChange={(a) => setStatus((prev) => (prev ? { ...prev, devices: prev.devices.map((x) => (x.id === d.id ? { ...x, alerts: { subscribed: a.subscribed, channels: a.channels, enabled: a.enabled, kinds: a.kinds, custom: a.custom, ...(a.problem !== undefined ? { problem: a.problem } : {}), ...(a.lastSentAt !== undefined ? { lastSentAt: a.lastSentAt } : {}) } } : x)) } : prev))} />
                </>
              )}>
              {d.connected > 0 ? <Smartphone aria-label={C.connected} className="size-icon text-ok" /> : null}
              <DropdownMenu label={`${d.name} menu`} align="end"
                entries={[{ kind: 'item', id: 'revoke', label: C.revoke, destructive: true, onSelect: () => setRemoving({ id: d.id, name: d.name }) }]}
                trigger={(p) => <IconButton {...p} label={`${d.name}: more`} size="xs" variant="quiet" data-testid="phone-device-menu"><Ellipsis aria-hidden /></IconButton>} />
            </SettingRow>
          </div>
        ))}
      </Section>

      <Section name="New chats" title="New chats">
        <PhoneAccessDefault />
      </Section>

      {/* ticket 1247: voice notes from the phone (engine, AssemblyAI key, whisper.cpp model). */}
      <VoiceNotesCard />
      <PlacedLabs home="phone" name="From the phone" />

      {s.enabled ? (
        <AdvancedFold count={2}>
          <Section name="Tailscale setup" title={C.tailscaleTitle}>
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
    </div>
  );
}
