import { ACTIVITY_TABS } from '@idx/protocol/config-activity-tabs';
import { useClient } from '../store/context';
import { relativeAge } from '../lib/format';
import { useLive } from './useLive';

const G = ACTIVITY_TABS.ledger;

/**
 * ticket 1602: one small line under the Usage tab, from the host's `usage.ledgerHealth`: replies recorded, when the last live reply and the last file scan
 * were, and how many agent files are archived. A host that cannot answer (the record is not available) leaves the line out; nothing is invented.
 */
export function LedgerHealth({ nonce, now }: { nonce: number; now: number }) {
  const client = useClient();
  const h = useLive(() => client.call('usage.ledgerHealth', {}), [client, nonce]);
  const d = h.data;
  if (!d) return null;
  const ago = (t: number | null, none: string, f: (a: string) => string): string => (t === null ? none : f(relativeAge(Math.max(0, now - t))));
  const line = d.enabled
    ? G.line(d.rows.toLocaleString('en-US'), ago(d.lastLiveRowAt, G.noLive, G.lastLive), d.fileScanRunning ? G.scanning : ago(d.lastFileScanAt, G.noScan, G.lastScan), G.archived(d.archive.files.toLocaleString('en-US')))
    : G.off;
  return <p data-testid="ledger-health" aria-label={G.label} className="type-caption text-subtle-foreground">{line}</p>;
}
