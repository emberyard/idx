import { useEffect, useState } from 'react';
import { UNITS } from '#config';
import { LINK_HOST } from '@idx/protocol';
import type { PhoneDevice, PhoneRemoteStatus } from '@idx/protocol/schemas';
import { formatAge } from '../lib/format';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { useLab } from '../store/labs';
import { Button, Dialog, DialogFooter, Input, Switch, toast } from '../ui';
import type { LinkStatusView } from '../host/rpc';
import { PairingQr } from './PhoneSettings';
import { AdvancedFold, Section, Sections, SettingRow } from './row';

/** Same words as `LINK_HOST.copy.kind`. */
const KIND = { native: 'iPhone app', browser: 'browser', guest: 'guest (view only, 12 h)' } as const;
/** Same id as `LINK_HOST.labId` and the Labs row. */
export const USE_ANYWHERE_LAB = 'phone.use-anywhere';

export const USE_ANYWHERE = {
  title: 'Use anywhere',
  switch: 'Use anywhere',
  relay: 'Relay address',
  off: 'Off',
  noAddress: 'No relay address',
  refused: 'Relay address refused',
  waiting: 'Waiting for a phone',
  paired: (n: number) => (n === 1 ? '1 device paired' : `${n} devices paired`),
  reachable: 'The relay is reachable.',
  looking: 'Looking for the relay.',
  down: 'The relay is not reachable.',
  add: 'Add a device',
  addLabel: 'New device',
  addHelp: 'Show a code this phone can scan.',
  expires: (minutes: number) => (minutes === 1 ? 'Expires in 1 minute.' : `Expires in ${minutes} minutes.`),
  expired: 'This code has expired.',
  phrase: 'Check phrase',
  pair: 'Pair',
  cancel: 'Cancel',
  locked: 'Pairing is paused. Wait, then add a device again.',
  none: 'No device yet.',
  never: 'Not yet',
  remove: 'Remove',
  removeTitle: (name: string) => `Remove ${name}`,
  removeBody: 'This device loses access at once. Pair it again to bring it back.',
  keep: 'Keep',
  may: 'Read chats, reply, and allow a low or medium risk request.',
  signOut: 'Sign out everywhere',
  signOutLabel: 'All devices',
  signOutBody: 'Every device is removed. Each one must pair again.',
  kindMissing: 'Paired phone',
} as const;

const qrLabel = 'Pairing code';

export interface UseAnywhereDevice {
  id: string;
  name: string;
  kind?: 'native' | 'browser' | 'guest';
  added: string;
  seen: string;
}

export interface UseAnywhereOffer {
  matrix: boolean[][];
  /** Minutes left. 0 means the code has expired. */
  minutesLeft: number;
  words: readonly string[] | null;
  locked: boolean;
}

export interface UseAnywhereViewProps {
  labOn: boolean;
  enabled: boolean;
  busy?: boolean;
  /** Plain status. Shown only while Use anywhere is on. */
  relayLine?: string;
  /** Stored relay address. Shown once the lab is on, including while the switch is off. */
  relayUrl?: string;
  relayError?: string | null;
  onRelay?: (url: string) => void;
  offer?: UseAnywhereOffer | null;
  devices?: UseAnywhereDevice[];
  onToggle?: (on: boolean) => void;
  onAdd?: () => void;
  onPair?: () => void;
  onCancelCode?: () => void;
  onRemove?: (id: string) => void;
  onSignOut?: () => void;
  /** Stories open the Advanced fold so the relay field is in the picture. The page starts closed. */
  detailsOpen?: boolean;
}

/** The pairing QR secret (`s`) never reaches a log, a toast, an error report, a tooltip, or the clipboard. */
export function redactPairingSecret(text: string): string {
  return text.replace(/([?&]s=)[^&\s"'<>]*/g, '$1');
}

function safe(text: string): string {
  return redactPairingSecret(text);
}

function deviceLine(d: UseAnywhereDevice): string {
  const kind = d.kind ? KIND[d.kind] : USE_ANYWHERE.kindMissing;
  return `${kind} · added ${d.added} · seen ${d.seen}`;
}

export function useAnywhereSummary(p: { labOn: boolean; enabled: boolean; relayUrl: string; relayError?: string | null; relayLine?: string; offer?: UseAnywhereOffer | null; devices: number }): string {
  if (!p.labOn || !p.enabled) return USE_ANYWHERE.off;
  if (p.relayError) return USE_ANYWHERE.refused;
  if (p.offer && p.offer.minutesLeft > 0) return USE_ANYWHERE.waiting;
  if (p.offer && p.offer.minutesLeft === 0) return USE_ANYWHERE.expired;
  if (!p.relayUrl.trim()) return USE_ANYWHERE.noAddress;
  if (p.relayLine && p.relayLine !== USE_ANYWHERE.reachable) return p.relayLine;
  if (p.devices > 0) return USE_ANYWHERE.paired(p.devices);
  return p.relayLine || USE_ANYWHERE.reachable;
}

/** Every visible state of Use anywhere. The kit sheet renders this; the page fills it from the host. */
function RelayField({ value, error, busy, onCommit }: { value: string; error?: string | null | undefined; busy: boolean; onCommit?: ((url: string) => void) | undefined }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  const commit = () => { if (draft.trim() !== value) onCommit?.(draft); };
  return (
    <SettingRow label={USE_ANYWHERE.relay} error={error}>
      <Input size="sm" aria-label={USE_ANYWHERE.relay} aria-invalid={error ? true : undefined} spellCheck={false} autoComplete="off" disabled={busy}
        maxLength={LINK_HOST.maxRelayUrlChars} value={draft} data-testid="use-anywhere-relay"
        onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } }} />
    </SettingRow>
  );
}

export function UseAnywhereView({ labOn, enabled, busy = false, relayLine, relayUrl = '', relayError, offer, devices = [], onToggle, onAdd, onPair, onCancelCode, onRemove, onSignOut, onRelay, detailsOpen = false }: UseAnywhereViewProps) {
  const [removing, setRemoving] = useState<UseAnywhereDevice | null>(null);
  const [signOut, setSignOut] = useState(false);
  const on = labOn && enabled;
  const shownError = relayError ? safe(relayError) : null;
  const shownLine = relayLine ? safe(relayLine) : undefined;
  const summary = useAnywhereSummary({ labOn, enabled, relayUrl, relayError: shownError, ...(shownLine ? { relayLine: shownLine } : {}), offer: offer ?? null, devices: devices.length });
  const code = offer ? (
    <div className="flex flex-col gap-3" data-testid="use-anywhere-code">
      {offer.locked ? <p role="alert">{USE_ANYWHERE.locked}</p> : null}
      {offer.minutesLeft > 0 ? (
        <>
          <PairingQr matrix={offer.matrix} label={qrLabel} />
          <p className="type-ui text-muted-foreground">{USE_ANYWHERE.expires(offer.minutesLeft)}</p>
          {offer.words ? (
            <p className="type-ui text-foreground" data-testid="use-anywhere-words" aria-label={`${USE_ANYWHERE.phrase}: ${offer.words.join(' ')}`}>
              {USE_ANYWHERE.phrase}: {offer.words.join(' ')}
            </p>
          ) : null}
          {offer.words ? <Button size="sm" variant="primary" className="self-start" disabled={busy} onClick={() => onPair?.()}>{USE_ANYWHERE.pair}</Button> : null}
        </>
      ) : <p role="alert" data-testid="use-anywhere-expired">{USE_ANYWHERE.expired}</p>}
      <Button size="sm" variant="secondary" className="self-start" disabled={busy} onClick={() => onCancelCode?.()}>{USE_ANYWHERE.cancel}</Button>
    </div>
  ) : null;
  return (
    <div className="flex flex-col gap-8" data-testid="use-anywhere" data-on={on ? 'yes' : 'no'}>
      <Sections>
      <Section name={USE_ANYWHERE.title} title={USE_ANYWHERE.title}>
        <SettingRow k="useAnywhere" help={USE_ANYWHERE.may}>
          <Switch aria-label={USE_ANYWHERE.switch} checked={on} disabled={busy || !labOn} onChange={(e) => onToggle?.(e.target.checked)} />
        </SettingRow>
        <SettingRow label={summary} attrs={{ 'data-testid': 'use-anywhere-status' }} />
        {on ? (
          <>
            {devices.length === 0 ? <SettingRow label={USE_ANYWHERE.none} attrs={{ 'data-testid': 'use-anywhere-empty' }} /> : devices.map((d) => (
              <SettingRow key={d.id} label={d.name} help={deviceLine(d)} attrs={{ 'data-device': d.id }}>
                <Button size="sm" variant="quiet" aria-label={`${USE_ANYWHERE.remove} ${d.name}`} onClick={() => setRemoving(d)}>{USE_ANYWHERE.remove}</Button>
              </SettingRow>
            ))}
            <SettingRow label={USE_ANYWHERE.addLabel} help={USE_ANYWHERE.addHelp} below={code}>
              <Button size="sm" variant="secondary" disabled={busy || Boolean(offer)} data-testid="use-anywhere-add" onClick={() => onAdd?.()}>{USE_ANYWHERE.add}</Button>
            </SettingRow>
            {devices.length > 0 ? (
              <SettingRow label={USE_ANYWHERE.signOutLabel} help={USE_ANYWHERE.signOutBody}>
                <Button size="sm" variant="quiet" data-testid="use-anywhere-sign-out" disabled={busy} onClick={() => setSignOut(true)}>{USE_ANYWHERE.signOut}</Button>
              </SettingRow>
            ) : null}
          </>
        ) : null}
      </Section>
      {labOn ? (
        <div data-testid="use-anywhere-details">
          <AdvancedFold count={1} startOpen={detailsOpen}>
            <Section name="Relay" title="Relay">
              <RelayField value={relayUrl} error={shownError} busy={busy} onCommit={onRelay} />
            </Section>
          </AdvancedFold>
        </div>
      ) : null}
      </Sections>
      <Dialog open={removing !== null} onOpenChange={(o) => { if (!o) setRemoving(null); }} title={USE_ANYWHERE.removeTitle(removing?.name ?? '')} description={USE_ANYWHERE.removeBody} severity="danger">
        <DialogFooter>
          <Button variant="primary" data-dialog-cancel onClick={() => setRemoving(null)}>{USE_ANYWHERE.keep}</Button>
          <Button variant="secondary" data-testid="use-anywhere-remove-confirm" onClick={() => { const id = removing?.id; setRemoving(null); if (id) onRemove?.(id); }}>{USE_ANYWHERE.remove}</Button>
        </DialogFooter>
      </Dialog>
      <Dialog open={signOut} onOpenChange={setSignOut} title={USE_ANYWHERE.signOut} description={USE_ANYWHERE.signOutBody} severity="danger">
        <DialogFooter>
          <Button variant="primary" data-dialog-cancel onClick={() => setSignOut(false)}>{USE_ANYWHERE.keep}</Button>
          <Button variant="secondary" data-testid="use-anywhere-sign-out-confirm" onClick={() => { setSignOut(false); onSignOut?.(); }}>{USE_ANYWHERE.signOut}</Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}

function relayLine(status: LinkStatusView | null): string {
  if (!status) return USE_ANYWHERE.looking;
  if (status.state === 'off' || status.state === 'error') {
    const err = status.error ? redactPairingSecret(status.error) : '';
    return err && !err.includes('/') && !err.includes('?') ? err : USE_ANYWHERE.down;
  }
  if (status.state === 'connecting') return USE_ANYWHERE.looking;
  return USE_ANYWHERE.reachable;
}

function redactStatus(status: LinkStatusView): LinkStatusView {
  const error = status.error ? redactPairingSecret(status.error) : undefined;
  const desk = status.desk.state === 'qr'
    ? { state: 'qr' as const, qr: { ...status.desk.qr, url: redactPairingSecret(status.desk.qr.url) } }
    : status.desk;
  return { ...status, ...(error ? { error } : {}), desk };
}

function deviceRows(devices: PhoneDevice[], now: number): UseAnywhereDevice[] {
  return devices.map((d) => ({
    id: d.id,
    name: d.name,
    ...(d.kind ? { kind: d.kind } : {}),
    added: formatAge(now - d.pairedAt),
    seen: d.lastSeenAt ? formatAge(now - d.lastSeenAt) : USE_ANYWHERE.never,
  }));
}

const emptyPhone = (): PhoneRemoteStatus => ({
  enabled: false, lan: false, port: 1, listening: 'off', lanUrls: [],
  tailscale: { installed: false, running: false, serving: false, serveCommand: '' },
  devices: [],
});

/** Settings ▸ Phone ▸ Use anywhere. Off (and silent) until the Labs switch is on and the owner turns this on. */
export function UseAnywhere() {
  const client = useClient();
  const lab = useLab(USE_ANYWHERE_LAB);
  const labOn = lab.state === 'on';
  const settings = useAsync(() => (labOn ? client.call('settings.get', {}) : Promise.resolve(null)), [labOn, client]);
  const [enabled, setEnabled] = useState(false);
  const [relayUrl, setRelayUrl] = useState('');
  const [relayError, setRelayError] = useState<string | null>(null);
  const [link, setLink] = useState<LinkStatusView | null>(null);
  const [phones, setPhones] = useState<PhoneRemoteStatus | null>(null);
  const [offer, setOffer] = useState<{ matrix: boolean[][]; expiresAt: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { setEnabled(settings.data?.useAnywhere === true); }, [settings.data]);

  useEffect(() => {
    if (!labOn) return undefined;
    let stop = false;
    void client.call('link.relay', {}).then((r) => { if (!stop) setRelayUrl(r.url); }, () => { if (!stop) setRelayUrl(''); });
    return () => { stop = true; };
  }, [labOn, client]);

  useEffect(() => {
    if (!enabled) {
      setLink(null);
      setOffer(null);
      return undefined;
    }
    let stop = false;
    const read = async () => {
      try {
        const [next, phone] = await Promise.all([client.call('link.status', {}), client.call('phone.status', {})]);
        if (!stop) { setLink(redactStatus(next)); setPhones(phone); }
      } catch (e) {
        if (!stop) setLink({ state: 'error', macId: null, error: redactPairingSecret(errorMessage(e)), desk: { state: 'idle' } });
      }
    };
    void read();
    const t = setInterval(() => { setNow(Date.now()); void read(); }, UNITS.secondMs);
    return () => { stop = true; clearInterval(t); };
  }, [enabled, client]);

  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      await client.call('settings.set', { useAnywhere: on });
      setEnabled(on);
      if (!on) { setLink(null); setOffer(null); }
    } catch (e) {
      toast({ title: USE_ANYWHERE.title, description: redactPairingSecret(errorMessage(e)), tone: 'error' });
    }
    setBusy(false);
  };

  const saveRelay = async (url: string) => {
    setBusy(true);
    try {
      const saved = await client.call('link.setRelay', { url });
      setRelayUrl(saved.url);
      setRelayError(null);
    } catch (e) {
      setRelayError(redactPairingSecret(errorMessage(e)));
    }
    setBusy(false);
  };

  const add = async () => {
    setBusy(true);
    try {
      const shown = await client.call('link.pair.show', { kind: 'native' });
      setOffer({ matrix: shown.qr, expiresAt: shown.expiresAt });
      setNow(Date.now());
      setLink(await client.call('link.status', {}));
    } catch (e) {
      toast({ title: USE_ANYWHERE.add, description: redactPairingSecret(errorMessage(e)), tone: 'warning' });
    }
    setBusy(false);
  };

  const minutesLeft = offer ? Math.max(0, Math.ceil((offer.expiresAt - now) / UNITS.minuteMs)) : 0;
  const sheet = link?.desk.state === 'sheet' ? link.desk.sheet : null;
  const viewOffer: UseAnywhereOffer | null = offer ? {
    matrix: offer.matrix,
    minutesLeft,
    words: sheet?.words ?? null,
    locked: link?.desk.state === 'locked',
  } : null;

  if (!labOn) return <UseAnywhereView labOn={false} enabled={false} />;

  return (
    <UseAnywhereView
      labOn
      enabled={enabled}
      busy={busy}
      relayUrl={relayUrl}
      relayError={relayError}
      onRelay={(url) => void saveRelay(url)}
      {...(enabled ? { relayLine: relayLine(link) } : {})}
      offer={enabled ? viewOffer : null}
      devices={enabled ? deviceRows((phones ?? emptyPhone()).devices, now) : []}
      onToggle={(on) => void toggle(on)}
      onAdd={() => void add()}
      onPair={() => {
        if (!sheet) return;
        setBusy(true);
        void client.call('link.pair.confirm', { sheetId: sheet.id }).then(() => { setOffer(null); }, (e: unknown) => toast({ title: USE_ANYWHERE.pair, description: redactPairingSecret(errorMessage(e)), tone: 'error' })).finally(() => setBusy(false));
      }}
      onCancelCode={() => {
        setOffer(null);
        void client.call('link.pair.cancel', {});
      }}
      onRemove={(id) => {
        setBusy(true);
        void client.call('phone.revoke', { deviceId: id }).then((next) => setPhones(next), (e: unknown) => toast({ title: USE_ANYWHERE.remove, description: redactPairingSecret(errorMessage(e)), tone: 'error' })).finally(() => setBusy(false));
      }}
      onSignOut={() => {
        setBusy(true);
        void client.call('link.signOutEverywhere', {}).then(() => setPhones((p) => (p ? { ...p, devices: [] } : p)), (e: unknown) => toast({ title: USE_ANYWHERE.signOut, description: redactPairingSecret(errorMessage(e)), tone: 'error' })).finally(() => setBusy(false));
      }}
    />
  );
}

/** Kit sheet: the states a person can land on, in both themes. */
export function UseAnywhereStates() {
  const matrix = [[true, false], [false, true]];
  const devices = [
    { id: 'd1', name: 'iPhone', kind: 'native' as const, added: '2 hours ago', seen: '4 minutes ago' },
    { id: 'd2', name: 'Work iPad', kind: 'native' as const, added: '1 day ago', seen: '1 hour ago' },
  ];
  return (
    <div className="flex flex-col gap-6" data-testid="use-anywhere-states">
      <UseAnywhereView labOn enabled={false} />
      <UseAnywhereView labOn enabled relayUrl="" detailsOpen />
      <UseAnywhereView labOn enabled relayUrl="wss://relay.example" relayLine={USE_ANYWHERE.down} devices={[]} detailsOpen />
      <UseAnywhereView labOn enabled relayUrl="wss://relay.example" relayLine={USE_ANYWHERE.looking} offer={{ matrix, minutesLeft: 4, words: null, locked: false }} detailsOpen />
      <UseAnywhereView labOn enabled relayUrl="wss://relay.example" relayLine={USE_ANYWHERE.reachable} devices={devices} />
      <UseAnywhereView labOn enabled relayUrl="http://relay.example" relayError="The relay address must be an https or wss address." detailsOpen />
    </div>
  );
}