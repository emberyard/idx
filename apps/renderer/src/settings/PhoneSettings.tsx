import { Copy, Smartphone } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { PHONE_REMOTE, UNITS } from '#config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import type { PhoneAlertKind, PhoneAlerts, PhoneDevice, PhonePairing, PhoneRemoteStatus } from '@idx/protocol/schemas';
import { preload } from '../host/preload';
import { formatAge } from '../lib/format';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Button, Dialog, Switch, toast } from '../ui';
import { Card, Row } from './parts';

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
          {a.custom ? <Button size="xs" variant="outline" disabled={busy} data-testid="phone-alerts-reset" onClick={() => void set({ reset: true })}>{AL.reset}</Button> : null}
          {a.subscribed ? <Button size="xs" variant="outline" disabled={busy} data-testid="phone-alerts-test" onClick={() => void test()}>{PHONE_REMOTE.app.alertsTest}</Button> : null}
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
  const pair = async (via: 'tailscale' | 'lan') => {
    try { setPairing(await client.call('phone.startPairing', { via })); setNow(Date.now()); } catch (e) { toast({ title: C.pairTitle, description: errorMessage(e), tone: 'warning' }); }
  };
  const revoke = async () => {
    if (!removing) return;
    try { setStatus(await client.call('phone.revoke', { deviceId: removing.id })); } catch (e) { toast({ title: C.revoke, description: errorMessage(e), tone: 'error' }); }
    setRemoving(null);
  };

  if (!s) return <Card><Row label={C.enable} description={loaded.error ?? C.enableHelp}><span /></Row></Card>;
  const listeningLine = s.error ?? (s.listening === 'lan' ? C.listeningLan(s.port) : s.listening === 'loopback' ? C.listeningLoopback(s.port) : C.notListening);
  const tailscaleReady = s.tailscale.running && s.tailscale.serving === true && Boolean(s.tailscale.dnsName);
  // One place: the pair card (title, QR actions, live code) exists only while the paired list is empty.
  const offerPair = s.enabled && s.devices.length === 0;
  const canPair = s.listening !== 'off' && (tailscaleReady || s.lanUrls.length > 0);
  const minutesLeft = pairing ? Math.max(0, Math.ceil((pairing.expiresAt - now) / UNITS.minuteMs)) : 0;

  return (
    <div className="flex flex-col gap-4" data-testid="phone-settings">
      <Card>
        <Row label={C.enable} description={s.enabled ? `${C.enableHelp} ${listeningLine}` : C.enableHelp}>
          <Switch aria-label={C.enable} checked={s.enabled} disabled={busy} onChange={(e) => void configure({ enabled: e.target.checked })} />
        </Row>
        {s.enabled ? (
          <Row label={C.lan} description={C.lanHelp}>
            <Switch aria-label={C.lan} checked={s.lan} disabled={busy} onChange={(e) => void configure({ lan: e.target.checked })} />
          </Row>
        ) : null}
        {!s.enabled && s.devices.length === 0 ? (
          <>
            <Row label={C.pairTitle} description={C.pairWhenOff}>
              <Button size="sm" variant="outline" data-testid="phone-pair-off" disabled={busy} onClick={() => void (async () => {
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
              })()}>{C.pairButton}</Button>
            </Row>
            <Row label={C.devicesTitle} description={C.noDevices}><span /></Row>
          </>
        ) : null}
      </Card>

      {offerPair ? (
        <Card>
          <Row label={C.pairTitle} description={canPair ? C.pairScan : C.pairNeedsAddress}>
            <div className="flex w-full basis-full flex-wrap justify-end gap-2">
              <Button size="sm" variant="primary" disabled={!canPair} data-testid={tailscaleReady ? 'phone-pair-tailscale' : 'phone-pair-lan'} onClick={() => void pair(tailscaleReady ? 'tailscale' : 'lan')}>{tailscaleReady ? C.pairViaTailscale : C.pairViaLan}</Button>
            </div>
          </Row>
          {s.pairingLocked && !pairing ? <p role="alert" data-testid="phone-pair-locked" className="px-4 pb-3 text-sm text-warning-foreground">{C.pairLocked}</p> : null}
          {pairing ? (
            <div className="flex flex-wrap items-center gap-4 px-4 py-4" data-testid="phone-pairing">
              <PairingQr matrix={pairing.qr} label={C.pairTitle} />
              <div className="flex min-w-0 flex-col gap-2">
                <p className="font-mono text-2xl font-semibold tracking-widest" data-testid="phone-pair-code">{pairing.code.slice(0, 4)} {pairing.code.slice(4)}</p>
                {pairing.url.startsWith('http://') ? <p className="text-xs text-warning-foreground" data-testid="phone-pair-plain">{C.pairPlainHttp}</p> : null}
                <p className="text-2xs break-all text-muted-foreground" title={pairing.url}>{pairing.url.replace(/^https?:\/\//, '')}</p>
                <p className="text-xs text-muted-foreground">{C.pairExpires(minutesLeft)}</p>
              </div>
            </div>
          ) : null}
        </Card>
      ) : null}

      {s.enabled ? (
        <Card>
          <Row label={C.tailscaleTitle} description={`${C.tailscaleWhy} ${tailscaleLine(s)}`}>
            {!s.tailscale.installed ? <Button size="sm" variant="outline" title={PHONE_REMOTE.tailscale.downloadUrl} onClick={() => void preload().openExternal(PHONE_REMOTE.tailscale.downloadUrl)}>Get Tailscale</Button> : <span />}
          </Row>
          {s.tailscale.serving ? null : (
            <div className="flex flex-col gap-2 px-4 py-3 text-sm">
              <div className="flex items-center gap-2">
                <code data-testid="phone-serve-command" className="min-w-0 flex-1 overflow-x-auto rounded-md bg-muted px-2 py-1 font-mono text-xs whitespace-nowrap">{s.tailscale.serveCommand}</code>
                <Button size="sm" variant="outline" onClick={() => copy(s.tailscale.serveCommand)}><Copy aria-hidden className="size-icon" />{C.copyCommand}</Button>
              </div>
              <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
                {C.tailscaleSteps.map((step) => <li key={step}>{step}</li>)}
              </ol>
            </div>
          )}
        </Card>
      ) : null}

      {!s.enabled && s.devices.length === 0 ? (
        <Card>
          <Row label={C.pairTitle} description={C.pairWhenOff}>
            <Button size="sm" data-testid="phone-pair-off" disabled={busy} onClick={() => void (async () => {
              setBusy(true);
              try {
                const next = await client.call('phone.configure', { enabled: true });
                setStatus(next);
                const via = next.tailscale.running && next.tailscale.serving === true && next.tailscale.dnsName ? 'tailscale' : next.lanUrls.length > 0 ? 'lan' : null;
                if (via && next.listening !== 'off') setPairing(await client.call('phone.startPairing', { via }));
              } catch (e) {
                toast({ title: C.pairTitle, description: errorMessage(e), tone: 'warning' });
              }
              setBusy(false);
            })()}>{C.pairButton}</Button>
          </Row>
        </Card>
      ) : null}

      <Card>
        <Row label={C.devicesTitle} description={s.devices.length === 0 ? C.noDevices : undefined}><span /></Row>
        {s.devices.length > 0 ? <p className="px-4 pb-2 text-xs text-muted-foreground">{AL.help}</p> : null}
        {s.devices.map((d) => (
          <div key={d.id}>
          <Row compact label={d.name}
            description={`${C.pairedAt} ${formatAge(Date.now() - d.pairedAt)} · ${C.lastSeen} ${d.lastSeenAt ? formatAge(Date.now() - d.lastSeenAt) : C.never}${d.lastVia ? ` · ${d.lastVia === 'tailscale' ? C.viaTailscale : C.viaLan}` : ''}`}>
            <div className="flex items-center gap-2">
              {d.connected > 0 ? <Smartphone aria-label={C.connected} className="size-icon text-success" /> : null}
              <Button size="xs" variant="outline" data-testid="phone-revoke" onClick={() => setRemoving({ id: d.id, name: d.name })}>{C.revoke}</Button>
            </div>
          </Row>
          {d.compat ? (
            <p className="px-4 pb-2 text-xs text-muted-foreground" data-testid="phone-compat">
              <span className="font-medium text-foreground">{(d.compat === 'phone-old' ? PHONE_COMPAT.copy.phoneOld : PHONE_COMPAT.copy.macBehind).title}.</span>{' '}
              {d.compat === 'phone-old' ? PHONE_COMPAT.copy.phoneOld.body(d.appVersion ?? '') : PHONE_COMPAT.copy.macBehind.body}
            </p>
          ) : null}
          <PhoneAlertsRows device={d} onChange={(a) => setStatus((prev) => (prev ? { ...prev, devices: prev.devices.map((x) => (x.id === d.id ? { ...x, alerts: { subscribed: a.subscribed, channels: a.channels, enabled: a.enabled, kinds: a.kinds, custom: a.custom, ...(a.problem !== undefined ? { problem: a.problem } : {}), ...(a.lastSentAt !== undefined ? { lastSentAt: a.lastSentAt } : {}) } } : x)) } : prev))} />
          </div>
        ))}
      </Card>

      <Dialog open={removing !== null} onOpenChange={(o) => { if (!o) setRemoving(null); }} title={`${C.revoke} ${removing?.name ?? ''}`} description={C.revokeConfirm} severity="danger">
        <div className="flex justify-end gap-2 p-4">
          <Button variant="primary" data-dialog-cancel onClick={() => setRemoving(null)}>{C.keep}</Button>
          <Button variant="outline" data-testid="phone-revoke-confirm" onClick={() => void revoke()}>{C.revoke}</Button>
        </div>
      </Dialog>
    </div>
  );
}
