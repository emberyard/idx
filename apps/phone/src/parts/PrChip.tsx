import type { PhoneShip, PrGlyph } from '@idx/phone-core';

/** A check's state by SHAPE (a still ring, a tick, a cross) and always beside its word; colour only backs it up. */
export function CheckGlyph({ kind }: { kind: PrGlyph }) {
  return (
    <svg className="check-glyph" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden data-testid="check-glyph" data-glyph={kind}>
      {kind === 'pending' ? <circle cx="8" cy="8" r="5.25" /> : kind === 'fail' ? <path d="M4 4l8 8M12 4l-8 8" /> : kind === 'merged' ? <><circle cx="12" cy="12" r="2" /><circle cx="4.5" cy="4.5" r="2" /><path d="M4.5 14.5V6.5a5 5 0 0 0 5 5" /></> : <path d="M3.5 8.5l3 3 6-6.5" />}
    </svg>
  );
}

/**
 * IDX-1166: the pull request chip of the chat header and of a Done row: "#894", the glyph, and (where there is room) the short word. A tap
 * opens the pull request on GitHub; a chip with no address is plain text. The accessible name carries the long word.
 */
export function PrChip({ ship, short = true, plain = false }: { ship: PhoneShip; short?: boolean; plain?: boolean }) {
  const label = `PR #${ship.number}: ${ship.hover}`;
  const body = (
    <>
      <span className="pr-num">#{ship.number}</span>
      {ship.glyph ? <CheckGlyph kind={ship.glyph} /> : null}
      {short ? <span className="pr-word">{ship.short}</span> : null}
    </>
  );
  const props = { className: 'pr-chip', 'data-testid': 'pr-chip', 'data-glyph': ship.glyph ?? 'none', 'data-kind': ship.kind, 'aria-label': label, title: label } as const;
  return ship.url && !plain ? <a {...props} href={ship.url} target="_blank" rel="noopener noreferrer">{body}</a> : <span {...props}>{body}</span>;
}
