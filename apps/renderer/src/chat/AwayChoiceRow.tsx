import { AWAY_ANSWER } from '@idx/protocol/config-away';
import type { NoticePart } from '@idx/protocol/schemas';
import { useIdxStore } from '../store/context';
import { Button, Tooltip } from '../ui';

const C = AWAY_ANSWER.copy;

/**
 * ticket 742: the quiet line after the app answered a question or plan while the person was away: what it chose and why, and Change,
 * which puts a message in the box (nothing is sent) to tell the agent a different choice.
 */
export function AwayChoiceRow({ part, sessionId }: { part: NoticePart & { awayChoice: NonNullable<NoticePart['awayChoice']> }; sessionId: string }) {
  const store = useIdxStore();
  const change = (): void => {
    store.setState((s) => ({ composerPut: { key: sessionId, text: C.changeDraft(part.awayChoice.chose), nonce: (s.composerPut?.nonce ?? 0) + 1 }, composerFocus: s.composerFocus + 1 }));
  };
  return (
    <div data-away-choice className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {part.detail ? (
        <Tooltip label={part.detail} className="min-w-0">
          <span aria-description={part.detail}>{part.title}</span>
        </Tooltip>
      ) : <span className="min-w-0">{part.title}</span>}
      <Button size="sm" variant="quiet" data-away-change onClick={change}>{C.change}</Button>
    </div>
  );
}
