import { Smartphone } from 'lucide-react';
import { DEVICES, PHONE_ENTRY, UNITS } from '#config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_LINK } from '@idx/protocol/config-phone-link';
import { plainPhoneName } from '@idx/protocol/config-phone-find';
import { pairedPhoneName } from '@idx/protocol/config-phone-native';
import type { PhoneDevice, PhoneRemoteStatus } from '@idx/protocol/schemas';
import { DimmedChip } from '../composer/DimmedChip';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { Button, Card, Tooltip } from '../ui';

const D = DEVICES;

type Via = NonNullable<PhoneDevice['lastVia']>;

/** One device's second line: what it is, connected now or when it was last seen, and how it last came in. */
export function deviceLine(d: PhoneDevice, now: number, viaWord?: (v: Via) => string): string {
  const kind = d.device ? D.kind.app : D.kind.other;
  const when = d.connected > 0 ? D.connectedNow : d.lastSeenAt !== undefined ? D.lastSeen(formatAge(Math.max(0, now - d.lastSeenAt))) : D.never;
  return [kind, when, d.lastVia && viaWord ? viaWord(d.lastVia) : null].filter(Boolean).join(' · ');
}

/** Whole days since a device that is not connected now was last seen (its pairing time when it never connected); null while connected. */
export function daysUnseen(d: PhoneDevice, now: number): number | null {
  if (d.connected > 0) return null;
  return Math.floor(Math.max(0, now - (d.lastSeenAt ?? d.pairedAt)) / (UNITS.minuteMs * UNITS.minutesPerHour * UNITS.hoursPerDay));
}

/**
 * The paired devices: name, kind, a dot for connected now or when it was last seen, and Remove (it asks first, then ends the connection at once).
 * Rename stays in place, dimmed, with its reason. A pairing not seen for `DEVICES.staleAfterDays` gets one amber line; nothing is removed on its own.
 */
export function DeviceList({ devices, now, viaWord, onRemove, onPairAgain, canPairAgain }: {
  devices: readonly PhoneDevice[]; now: number; viaWord?: (v: Via) => string; onRemove(d: PhoneDevice): void; onPairAgain(): void; canPairAgain: boolean;
}) {
  if (devices.length === 0) return <p className="type-meta text-muted-foreground" data-testid="devices-none">{D.none}</p>;
  const sorted = [...devices].sort((a, b) => (b.connected - a.connected) || ((b.lastSeenAt ?? 0) - (a.lastSeenAt ?? 0)));
  return (
    <Card padded={false} className="flex flex-col overflow-hidden" data-testid="devices-list">
      <ul className="flex flex-col divide-y divide-separator">
        {sorted.map((d) => {
          const name = pairedPhoneName(plainPhoneName(d.name), d.device);
          const on = d.connected > 0;
          const days = daysUnseen(d, now);
          const stale = days !== null && days >= D.staleAfterDays;
          return (
            <li key={d.id} data-device-row={d.id} data-connected={on || undefined} className="flex min-w-0 items-start gap-3 px-4 py-3">
              <Smartphone aria-hidden className="mt-0.5 size-icon shrink-0 text-muted-foreground" />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate type-ui text-foreground" data-testid="device-name">{name}</span>
                <span className="flex min-w-0 items-center gap-1.5 type-meta text-muted-foreground" data-testid="device-line">
                  <span aria-hidden data-testid="device-dot" className={cn('inline-block size-2 shrink-0 rounded-full', on ? 'bg-ok' : 'bg-border')} />
                  <span className="min-w-0 truncate">{deviceLine(d, now, viaWord)}</span>
                </span>
                {stale ? <span className="type-meta text-attn-text" data-testid="device-stale">{D.stale(days)}</span> : null}
                {d.compat ? (
                  <span className="type-meta text-muted-foreground" data-testid="phone-compat">
                    <span className="font-medium text-foreground">{(d.compat === 'phone-old' ? PHONE_COMPAT.copy.phoneOld : PHONE_COMPAT.copy.macBehind).title}.</span>{' '}
                    {d.compat === 'phone-old' ? PHONE_COMPAT.copy.phoneOld.body(d.appVersion ?? '') : PHONE_COMPAT.copy.macBehind.body}
                  </span>
                ) : null}
                {d.pairAgain && canPairAgain ? (
                  <span className="flex flex-wrap items-center gap-2 type-meta text-muted-foreground" data-testid="phone-pair-again">
                    {PHONE_LINK.copy.pairAgain}
                    <Button size="sm" variant="secondary" onClick={onPairAgain}>{D.addTitle}</Button>
                  </span>
                ) : null}
                {d.pending ? <span className="type-meta text-muted-foreground" data-testid="phone-pending">{PHONE_ENTRY.pending}</span> : null}
                {d.cannotConnect ? <span className="type-meta text-muted-foreground" data-testid="phone-cannot-connect">{PHONE_ENTRY.cannotConnect}</span> : null}
                {d.replacedAt !== undefined ? (
                  <span className="type-meta text-muted-foreground" data-testid="phone-replaced">
                    {PHONE_LINK.copy.replaced(new Date(d.replacedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }))}
                  </span>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <DimmedChip toolbar label={`${D.rename} ${name}`} reason={D.renameNotYet} data-testid="device-rename">{D.rename}</DimmedChip>
                <Tooltip label={D.removeHelp}>
                  <Button size="sm" variant="secondary" aria-label={`${D.remove} ${name}`} data-testid="device-remove" onClick={() => onRemove(d)}>{D.remove}</Button>
                </Tooltip>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** Which ways in are on now: Tailscale serving, encrypted home Wi-Fi listening, unencrypted home Wi-Fi allowed. Phone access off = none. */
export function waysInUse(s: PhoneRemoteStatus, unencrypted: boolean): Set<'tailscale' | 'sealed' | 'lan'> {
  const on = new Set<'tailscale' | 'sealed' | 'lan'>();
  if (!s.enabled || s.listening === 'off') return on;
  if (s.tailscale.running && s.tailscale.serving === true && s.tailscale.dnsName) on.add('tailscale');
  if ((s.sealedUrls ?? []).length > 0 || s.sealedPort !== undefined) on.add('sealed');
  if (unencrypted && s.listening === 'lan') on.add('lan');
  return on;
}

/** How devices reach this Mac, in plain words, one card each; the ones on now say so. The switches stay in the settings below. */
export function HowCards({ inUse }: { inUse: ReadonlySet<string> }) {
  return (
    <ul className="grid gap-3 @2xl:grid-cols-3" data-testid="devices-how">
      {D.how.map((h) => {
        const on = inUse.has(h.id);
        return (
          <li key={h.id} data-device-how={h.id} data-in-use={on || undefined} className="flex">
            <Card className={cn('flex flex-1 flex-col gap-1', on ? 'border-foreground/40' : null)}>
              <span className="flex items-start justify-between gap-2 type-ui font-medium text-foreground">
                {h.name}
                {on ? <span className="shrink-0 type-caption font-normal text-muted-foreground" data-testid="device-how-in-use">{D.inUse}</span> : null}
              </span>
              <span className="type-meta text-muted-foreground">{h.text}</span>
            </Card>
          </li>
        );
      })}
    </ul>
  );
}
