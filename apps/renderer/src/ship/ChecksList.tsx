import { UNITS } from '#config';
import { SHIP_UI, REVIEW } from '@idx/protocol/config-review';
import type { PrCheck } from '@idx/protocol/schemas';
import { preload } from '../host/preload';
import { Button } from '../ui';
import { CheckGlyph } from './CheckGlyph';

const rank = { fail: 0, cancel: 1, pending: 2, pass: 3, skipping: 4 } as const;

function seconds(c: PrCheck): number | null {
  if (!c.startedAt || !c.completedAt) return null;
  const s = (Date.parse(c.completedAt) - Date.parse(c.startedAt)) / UNITS.secondMs;
  return Number.isFinite(s) && s >= 0 ? Math.round(s) : null;
}

/** The checks of the PR, failing first: glyph and word, name, workflow, how long it took, and Open (the browser). */
export function ChecksList({ checks, unavailable }: { checks: readonly PrCheck[]; unavailable?: string | null }) {
  if (unavailable) return <p data-testid="checks-unavailable" className="text-sm text-muted-foreground">{REVIEW.copy.checksList.unavailable(unavailable)}</p>;
  if (checks.length === 0) return <p data-testid="checks-empty" className="text-sm text-muted-foreground">{SHIP_UI.noChecks}</p>;
  const sorted = [...checks].sort((a, b) => rank[a.bucket] - rank[b.bucket]);
  return (
    <ul data-testid="checks-list" aria-label={SHIP_UI.checksHead} className="flex flex-col">
      {sorted.map((c, i) => {
        const d = seconds(c);
        const glyph = c.bucket === 'pass' ? 'pass' : c.bucket === 'pending' ? 'pending' : c.bucket === 'fail' || c.bucket === 'cancel' ? 'fail' : null;
        return (
          <li key={`${c.name}:${i}`} data-testid="check-row" data-bucket={c.bucket} className="flex min-h-row-slim min-w-0 items-center gap-2 text-sm">
            {glyph ? <CheckGlyph kind={glyph} /> : <span aria-hidden className="size-icon-status shrink-0" />}
            <span className="min-w-16 shrink-0 whitespace-nowrap text-muted-foreground">{SHIP_UI.checkWord[c.bucket]}</span>
            <span className="min-w-0 flex-1 truncate text-foreground" title={c.name}>{c.name}</span>
            {c.workflow ? <span className="hidden min-w-0 max-w-40 truncate text-muted-foreground @md:inline" title={c.workflow}>{c.workflow}</span> : null}
            <span className="min-w-14 shrink-0 whitespace-nowrap text-right tabular-nums text-muted-foreground">{d === null ? '' : SHIP_UI.duration(d)}</span>
            {c.link ? <Button size="sm" variant="quiet" onClick={() => void preload().openExternal(c.link)}>{REVIEW.copy.checksList.open}</Button> : <span className="w-10 shrink-0" />}
          </li>
        );
      })}
    </ul>
  );
}
