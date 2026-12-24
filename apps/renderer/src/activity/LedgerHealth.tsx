import { ACTIVITY_TABS } from '@idx/protocol/config-activity-tabs';
import { DISK_SPACE } from '@idx/protocol/config-disk-space';
import { Button } from '../ui';
import type { UsageLedgerHealth } from '@idx/protocol/schemas';
import { relativeAge } from '../lib/format';

const G = ACTIVITY_TABS.ledger;

/**
 * ticket 1602: one small line about the record, from the host's `usage.ledgerHealth` (ticket 1595: read once by the page, which also needs its first-reply time): replies recorded, when the last live reply and the last file scan
 * were, and how many agent files are archived. A host that cannot answer (the record is not available) leaves the line out; nothing is invented.
 */
export function LedgerHealth({ health: d, now, full = false, onChangeLimit }: { health: UsageLedgerHealth | null; now: number; /** ticket 1899: the whole line (Activity ⋯, how usage is read). The page itself says only what is wrong: recording off, copying stopped. */ full?: boolean; onChangeLimit: () => void }) {
  if (!d) return null;
  const ago = (t: number | null, none: string, f: (a: string) => string): string => (t === null ? none : f(relativeAge(Math.max(0, now - t))));
  const line = d.enabled
    ? G.line(d.rows.toLocaleString('en-US'), ago(d.lastLiveRowAt, G.noLive, G.lastLive), d.fileScanRunning ? G.scanning : ago(d.lastFileScanAt, G.noScan, G.lastScan), G.archived(d.archive.files.toLocaleString('en-US')))
    : G.off;
  // ticket 1867: the host's own line when copying has stopped (the size limit, or low disk space).
  const stopped = d.enabled && d.archive.on ? d.archive.line : null;
  return (
    <>
      {full || !d.enabled ? <p data-testid="ledger-health" aria-label={G.label} className="type-caption text-subtle-foreground">{line}</p> : null}
      {stopped ? (
        <p data-testid="ledger-archive-line" className="type-caption text-muted-foreground">
          {stopped}{' '}
          {d.archive.capReached ? <Button look="text" variant="quiet" size="sm" data-testid="ledger-archive-limit" className="inline-flex" onClick={onChangeLimit}>{DISK_SPACE.copy.changeLimit}</Button> : null}
        </p>
      ) : null}
    </>
  );
}
