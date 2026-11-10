import { EllipsisVertical } from 'lucide-react';
import { PHONE_REMOTE } from '#config';
import type { PhoneAlertKind, PhoneAlerts as Alerts, PhoneDevice, PhoneRemoteStatus } from '@idx/protocol/schemas';
import { useEffect, useRef, useState } from 'react';
import { formatAge } from '../lib/format';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Button, Dialog, DialogFooter, DropdownMenu, IconButton, Switch, toast } from '../ui';
import { SettingRow } from './row';

const AL = PHONE_REMOTE.push.copy;

function alertLine(d: PhoneDevice): string {
  const a = d.alerts;
  if (!a) return AL.notSubscribed;
  if (a.problem === 'gone') return AL.gone;
  if (typeof a.problem === 'number') return AL.failed(a.problem);
  if (!a.subscribed) return AL.notSubscribed;
  return a.lastSentAt ? `${AL.subscribed} ${AL.lastSent} ${formatAge(Date.now() - a.lastSentAt)}.` : AL.subscribed;
}

/**
 * ticket 624 S2, ticket 1165 (L1): one phone's alerts as rows of Notifications ▸ Phone alerts: on or off, each kind, a reset that asks first (it can turn more
 * alerts on) and a test alert in the phone's menu. The phone itself turns alerts on (its permission); here they are switched off per phone and per kind.
 */
function PhoneBlock({ device, onChange }: { device: PhoneDevice; onChange: (a: Alerts) => void }) {
  const client = useClient();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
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
    <div data-testid="phone-alerts" data-device={device.id} className="border-b border-border/70 last:border-b-0">
      <SettingRow label={device.name} help={alertLine(device)} changed={a.custom} defaultLabel={`On, every kind`} onReset={() => setConfirming(true)} disabled={busy}
        onActivate={() => void set({ enabled: !a.enabled })}>
        {a.subscribed ? (
          <DropdownMenu label={`${device.name}: more`} align="end"
            entries={[{ kind: 'item', id: 'test', label: PHONE_REMOTE.app.alertsTest, disabled: busy, onSelect: () => void test() }]}
            trigger={(p) => <IconButton {...p} label={`${device.name}: more`} size="xs" variant="ghost-muted" data-testid="phone-alerts-menu"><EllipsisVertical aria-hidden /></IconButton>} />
        ) : null}
        <Switch aria-label={`${AL.enabled}: ${device.name}`} checked={a.enabled} disabled={busy} onChange={(e) => void set({ enabled: e.target.checked })} />
      </SettingRow>
      {a.enabled ? PHONE_REMOTE.push.kinds.map((k) => (
        <SettingRow key={k} label={AL.kindRow[k]} {...(AL.kindRow[k] === AL.kindLabel[k] ? {} : { more: AL.kindLabel[k] })} disabled={busy} onActivate={() => void set({ kinds: { [k]: !a.kinds[k] } })}>
          <Switch aria-label={`${AL.kindLabel[k]}: ${device.name}`} data-testid={`phone-alerts-${k}`} checked={a.kinds[k]} disabled={busy} onChange={(e) => void set({ kinds: { [k]: e.target.checked } })} />
        </SettingRow>
      )) : null}
      <Dialog open={confirming} onOpenChange={setConfirming} title={AL.resetTitle(device.name)} description={AL.resetBody} severity="danger" initialFocusRef={cancel}>
        <DialogFooter>
          <Button ref={cancel} variant="outline" onClick={() => setConfirming(false)}>Cancel</Button>
          <Button variant="outline" data-testid="phone-alerts-reset" onClick={() => { setConfirming(false); void set({ reset: true }); }}>{AL.reset}</Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}

/** Notifications ▸ Phone alerts: one block per paired phone, from the same `phone.status` the Phone page reads. */
export function PhoneAlertRows() {
  const client = useClient();
  const loaded = useAsync(() => client.call('phone.status', {}), []);
  const [status, setStatus] = useState<PhoneRemoteStatus | null>(null);
  useEffect(() => client.on('phone.changed', (next) => setStatus(next)), [client]);
  useEffect(() => { if (loaded.data) setStatus(loaded.data); }, [loaded.data]);
  const devices = (status ?? loaded.data)?.devices.filter((d) => d.alerts) ?? [];
  if (devices.length === 0) return <p data-testid="phone-alerts-none" className="px-4 py-3 type-meta text-muted-foreground">{AL.none}</p>;
  const patch = (id: string, a: Alerts) => setStatus((prev) => (prev ? { ...prev, devices: prev.devices.map((x) => (x.id === id ? { ...x, alerts: { subscribed: a.subscribed, channels: a.channels, enabled: a.enabled, kinds: a.kinds, custom: a.custom, ...(a.problem !== undefined ? { problem: a.problem } : {}), ...(a.lastSentAt !== undefined ? { lastSentAt: a.lastSentAt } : {}) } } : x)) } : prev));
  return <>{devices.map((d) => <PhoneBlock key={d.id} device={d} onChange={(a) => patch(d.id, a)} />)}</>;
}
