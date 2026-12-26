import { SPEND_ALERTS, formatUsd, resolveSpendLimits, spendAlerts } from '@idx/protocol/config-spend';
import { localDay } from '@idx/protocol/observability';
import { DollarSign } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { SlotItem } from '../chat/slot/Slot';
import { useLab } from '../store/labs';
import { useClient, useIdx } from '../store/context';
import { isMetered } from '../store/profiles';
import { TextLink } from '../ui';
import { useResync } from '../store/resync';


const dismissKey = (kind: string, day: string): string => `idx.spend.dismissed.${kind}.${day}`;
const today = (): string => localDay(Date.now());

/**
 * ticket 747 P5 (Labs ▸ Spend alerts): one calm line above the composer when a chat on a metered (API key) account sits past the
 * day, month or chat line from Settings. It names the most pressing alert only, never blocks sending, and "Dismiss for today"
 * hides it until tomorrow (kept in this window's local storage). The amounts are the CLIs' own cost figures, so they lag a turn.
 */
export function SpendBanner({ profileId, sessionId = null }: { profileId: string | null; sessionId?: string | null }) {
  const lab = useLab(SPEND_ALERTS.labId);
  const client = useClient();
  const account = useIdx((s) => s.profiles.find((p) => p.id === profileId) ?? null);
  const metered = account !== null && isMetered(account);
  const [alert, setAlert] = useState<ReturnType<typeof spendAlerts>[number] | null>(null);
  const [hidden, setHidden] = useState(false);
  const active = lab.state !== 'off' && metered;
  const sync = useResync('spend-banner');
  useEffect(() => {
    if (!active) { setAlert(null); return; }
    let live = true;
    const read = async () => {
      try {
        const [spend, settings] = await Promise.all([client.call('usage.spend', sessionId ? { sessionId } : {}), client.call('settings.get', {})]);
        if (!live) return;
        const top = spendAlerts(spend, resolveSpendLimits(settings.spendAlerts))[0] ?? null;
        setAlert(top);
        setHidden(top !== null && localStorage.getItem(dismissKey(top.kind, today())) === '1');
      } catch { /* the line stays as it was; money is never guessed */ }
    };
    void read();
    const t = setInterval(() => void read(), SPEND_ALERTS.refreshMs);
    return () => { live = false; clearInterval(t); };
  }, [active, client, sessionId, sync]);
  if (!active || alert === null || hidden) return null;
  const C = SPEND_ALERTS.copy.banner;
  return (
    <SlotItem rank="blocker" order={3} line={CALM_SCREEN.slot.spend}>
    <p role="status" data-testid="spend-banner" data-spend-kind={alert.kind} className="mb-2 flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
      <DollarSign aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{C[alert.kind](formatUsd(alert.spentUsd), formatUsd(alert.limitUsd))}</span>
      <TextLink className="shrink-0"
        onClick={() => { localStorage.setItem(dismissKey(alert.kind, today()), '1'); setHidden(true); }}>{C.dismiss}</TextLink>
    </p>
    </SlotItem>
  );
}
