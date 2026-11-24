import type { PrCheck, PrInfo } from '@idx/protocol/schemas';
import { preload } from '../host/preload';
import { cn } from '../lib/cn';
import { CheckGlyph } from './CheckGlyph';
import { chipWord } from './model';
import { Button, Tooltip } from '../ui';

/**
 * ticket 1166 (lane E, spec 5.7): the PR chip: "#12" and a check glyph (a still ring, a tick, a cross) and the word on hover and, where there is
 * room, beside it. The glyph is shape plus word, never colour alone. `onPress` (the header, the bar) opens the Checks list; without it the chip opens
 * the PR in the browser.
 */
export function PrChip({ sessionId, pr, checks, onPress, expanded, short = true, className }: {
  sessionId: string; pr: PrInfo; checks: readonly PrCheck[]; onPress?: () => void; expanded?: boolean; short?: boolean; className?: string;
}) {
  const w = chipWord(pr, checks);
  const label = `PR #${pr.number}: ${w.hover}`;
  const click = (): void => { if (onPress) onPress(); else if (pr.url) void preload().openExternal(pr.url); };
  return (
    <Tooltip bare describe={false} label={label}>
    <Button variant="quiet" size="sm" data-testid="pr-chip" data-link="pr" data-pr-checks={pr.checks} data-glyph={w.glyph ?? 'none'} data-session={sessionId} aria-label={label}
      {...(onPress ? { 'aria-expanded': expanded === true } : {})} onClick={click} className={cn('inline-flex min-w-0 max-w-48 shrink items-center gap-1 text-muted-foreground', className)}>
      <span className="shrink-0 tabular-nums">#{pr.number}</span>
      {w.glyph ? <CheckGlyph kind={w.glyph} /> : null}
      {short ? <span className={cn('truncate', w.glyph === 'fail' && 'text-error-foreground')}>{w.short}</span> : null}
    </Button>
    </Tooltip>
  );
}
