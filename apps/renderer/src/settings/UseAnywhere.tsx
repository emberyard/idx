import { useEffect, useState } from 'react';
import { UNITS } from '#config';
import { LINK_HOST } from '@idx/protocol';
import type { PhoneDevice, PhoneRemoteStatus } from '@idx/protocol/schemas';
import { formatAge } from '../lib/format';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { useLab } from '../store/labs';
import { Button, Dialog, DialogFooter, Input, Notice, Switch, Table, Td, Th, Tr, toast } from '../ui';
import type { LinkStatusView } from '../host/rpc';
import { PairingQr } from './PhoneSettings';
import { Section, SettingRow } from './row';

/** Same words as `LINK_HOST.copy.kind`. */
const KIND = { native: 'iPhone app', browser: 'browser', guest: 'guest (view only, 12 h)' } as const;
/** Same id as `LINK_HOST.labId` and the Labs row. */
export const USE_ANYWHERE_LAB = 'phone.use-anywhere';

export const USE_ANYWHERE = {
  title: 'Use anywhere',
  switch: 'Use anywhere',
  relay: 'Relay address',
  labsOff: 'Turn on Use anywhere in Labs. It stays off until you do.',
  /** The one help line for this section. */
  relayBlind: 'The relay forwards sealed messages. It cannot read them.',
  reachable: 'The relay is reachable.',
  looking: 'Looking for the relay.',
  down: 'The relay is not reachable.',
  add: 'Add a device',
  oneEach: 'One device per code.',
  expires: (minutes: number) => (minutes === 1 ? 'Expires in 1 minute.' : `Expires in ${minutes} minutes.`),
  expired: 'This code has expired.',
  wordsWait: 'The four-word check phrase appears when the device scans this code.',
  phrase: 'Check phrase',
  pair: 'Pair',
  cancel: 'Cancel',
  locked: 'Pairing is paused. Wait, then add a device again.',
  devices: 'Devices',
  none: 'No device yet.',
  name: 'Name',
  kind: 'Kind',
  added: 'Added',
  seen: 'Last seen',
  never: 'Not yet',
  remove: 'Remove',
  removeTitle: (name: string) => `Remove ${name}`,
  removeBody: 'This device loses access at once. Pair it again to bring it back.',
  keep: 'Keep',
  powers: 'What a remote device may do',
  may: 'Read chats, reply, and allow a low or medium risk request.',
  mayNot: 'A high-risk Allow, Always allow, and Bypass need Face ID on the iPhone, or this Mac. A browser on the relay cannot do those.',
  signOut: 'Sign out everywhere',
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

export function UseAnywhereView({ labOn, enabled, busy = false, relayLine, relayUrl = '', relayError, offer, devices = [], onToggle, onAdd, onPair, onCancelCode, onRemove, onSignOut, onRelay }: UseAnywhereViewProps) {
  const [removing, setRemoving] = useState<UseAnywhereDevice | null>(null);
  const [signOut, setSignOut] = useState(false);
  const on = labOn && enabled;
  return (
    <div className="flex flex-col gap-6" data-testid="use-anywhere" data-on={on ? 'yes' : 'no'}>
      <Section name={USE_ANYWHERE.title} title={USE_ANYWHERE.title}>
        <SettingRow k="useAnywhere">
          <Switch aria-label={USE_ANYWHERE.switch} checked={on} disabled={busy || !labOn} onChange={(e) => onToggle?.(e.target.checked)} />
        </SettingRow>
        {labOn ? <RelayField value={relayUrl} error={relayError} busy={busy} onCommit={onRelay} /> : null}
        {!labOn ? <p className="type-ui text-muted-foreground" data-testid="use-anywhere-labs">{USE_ANYWHERE.labsOff}</p> : null}
        {on && relayLine ? <p role="status" data-testid="use-anywhere-status" className="type-ui text-foreground">{relayLine}</p> : null}
        {on ? (
          <SettingRow label={USE_ANYWHERE.add} help={USE_ANYWHERE.oneEach}
            below={offer ? (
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
                    ) : <p className="type-ui text-muted-foreground">{USE_ANYWHERE.wordsWait}</p>}
                    {offer.words ? <Button size="sm" variant="primary" disabled={busy} onClick={() => onPair?.()}>{USE_ANYWHERE.pair}</Button> : null}
                  </>
                ) : <p role="alert" data-testid="use-anywhere-expired">{USE_ANYWHERE.expired}</p>}
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => onCancelCode?.()}>{USE_ANYWHERE.cancel}</Button>
              </div>
            ) : undefined}>
            <Button size="sm" variant={offer ? 'secondary' : 'primary'} disabled={busy || Boolean(offer)} data-testid="use-anywhere-add" onClick={() => onAdd?.()}>{USE_ANYWHERE.add}</Button>
          </SettingRow>
        ) : null}
      </Section>
      {on ? (
        <Section name={USE_ANYWHERE.devices} title={USE_ANYWHERE.devices}>
          {devices.length === 0 ? <p className="type-ui text-muted-foreground" data-testid="use-anywhere-empty">{USE_ANYWHERE.none}</p> : (
            <Table label={USE_ANYWHERE.devices}>
              <thead><tr><Th>{USE_ANYWHERE.name}</Th><Th>{USE_ANYWHERE.kind}</Th><Th>{USE_ANYWHERE.added}</Th><Th>{USE_ANYWHERE.seen}</Th><Th>{USE_ANYWHERE.remove}</Th></tr></thead>
              <tbody>
                {devices.map((d) => (
                  <Tr key={d.id} data-device={d.id}>
                    <Td>{d.name}</Td>
                    <Td>{d.kind ? KIND[d.kind] : USE_ANYWHERE.kindMissing}</Td>
                    <Td>{d.added}</Td>
                    <Td>{d.seen}</Td>
                    <Td><Button size="sm" variant="secondary" aria-label={`${USE_ANYWHERE.remove} ${d.name}`} onClick={() => setRemoving(d)}>{USE_ANYWHERE.remove}</Button></Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
          {devices.length > 0 ? <Button size="sm" variant="secondary" data-testid="use-anywhere-sign-out" disabled={busy} onClick={() => setSignOut(true)}>{USE_ANYWHERE.signOut}</Button> : null}
        </Section>
      ) : null}
      {on ? (
        <Section name={USE_ANYWHERE.powers} title={USE_ANYWHERE.powers}>
          <SettingRow label={USE_ANYWHERE.may} />
          <SettingRow label={USE_ANYWHERE.mayNot} />
        </Section>
      ) : null}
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
  if (status.state === 'off' || status.state === 'error') return status.error && !status.error.includes('/') ? status.error : USE_ANYWHERE.down;
  if (status.state === 'connecting') return USE_ANYWHERE.looking;
  return USE_ANYWHERE.reachable;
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
        if (!stop) { setLink(next); setPhones(phone); }
      } catch (e) {
        if (!stop) setLink({ state: 'error', macId: null, error: errorMessage(e), desk: { state: 'idle' } });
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
      toast({ title: USE_ANYWHERE.title, description: errorMessage(e), tone: 'error' });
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
      setRelayError(errorMessage(e));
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
      toast({ title: USE_ANYWHERE.add, description: errorMessage(e), tone: 'warning' });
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
        void client.call('link.pair.confirm', { sheetId: sheet.id }).then(() => { setOffer(null); }, (e: unknown) => toast({ title: USE_ANYWHERE.pair, description: errorMessage(e), tone: 'error' })).finally(() => setBusy(false));
      }}
      onCancelCode={() => {
        setOffer(null);
        void client.call('link.pair.cancel', {});
      }}
      onRemove={(id) => {
        setBusy(true);
        void client.call('phone.revoke', { deviceId: id }).then((next) => setPhones(next), (e: unknown) => toast({ title: USE_ANYWHERE.remove, description: errorMessage(e), tone: 'error' })).finally(() => setBusy(false));
      }}
      onSignOut={() => {
        setBusy(true);
        void client.call('link.signOutEverywhere', {}).then(() => setPhones((p) => (p ? { ...p, devices: [] } : p)), (e: unknown) => toast({ title: USE_ANYWHERE.signOut, description: errorMessage(e), tone: 'error' })).finally(() => setBusy(false));
      }}
    />
  );
}

/** Kit sheet: the states a person can land on, in both themes. */
export function UseAnywhereStates() {
  const matrix = [[true, false], [false, true]];
  const device = { id: 'd1', name: "Rahul's iPhone", kind: 'native' as const, added: '2 hours ago', seen: '4 minutes ago' };
  return (
    <div className="flex flex-col gap-6" data-testid="use-anywhere-states">
      <UseAnywhereView labOn={false} enabled={false} />
      <UseAnywhereView labOn enabled={false} />
      <UseAnywhereView labOn enabled relayLine={USE_ANYWHERE.down} devices={[]} />
      <UseAnywhereView labOn enabled relayLine={USE_ANYWHERE.reachable} devices={[device]} />
      <UseAnywhereView labOn enabled relayLine={USE_ANYWHERE.looking} offer={{ matrix, minutesLeft: 0, words: null, locked: false }} />
      <UseAnywhereView labOn enabled relayLine={USE_ANYWHERE.reachable} offer={{ matrix, minutesLeft: 4, words: ['apple', 'river', 'stone', 'cloud'], locked: false }} devices={[device, { id: 'g1', name: 'Borrowed browser', kind: 'guest', added: '1 hour ago', seen: USE_ANYWHERE.never }]} />
      <Notice variant="info">{USE_ANYWHERE.relayBlind}</Notice>
    </div>
  );
}