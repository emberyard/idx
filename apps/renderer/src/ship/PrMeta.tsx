import { chipWord } from './model';
import { CheckGlyph } from './CheckGlyph';
import { usePr } from './usePr';
import { Tooltip } from '../ui/Tooltip';

/**
 * ticket 1166 (lane E, spec 5.7): the sidebar row's PR mark: "#12" and the check glyph, only when the chat has a pull request, on the row's trail
 * beside the age. It calls nothing: it shows what the host's `pr` event (or the header) already brought. The word is the hover text; the glyph is a shape.
 */
export function PrMeta({ sessionId }: { sessionId: string }) {
  const { pr, checks } = usePr(sessionId, { ask: false });
  if (!pr || pr.state !== 'OPEN') return null;
  const w = chipWord(pr, checks);
  const label = `PR #${pr.number}: ${w.hover}`;
  return (
    <Tooltip bare label={label}>
    <span data-testid="row-pr" data-glyph={w.glyph ?? 'none'} aria-label={label} role="img" className="inline-flex shrink-0 items-center gap-1 type-caption tabular-nums">
      {/* The glyph alone when there is one (the number and the word are on hover): a long chat title keeps its room. */}
      {w.glyph ? <CheckGlyph kind={w.glyph} /> : <>#{pr.number}</>}
    </span>
    </Tooltip>
  );
}
