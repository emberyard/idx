import { AWAY_ANSWER } from '@idx/protocol/config-away';
import type { NoticePart } from '@idx/protocol/schemas';
import { useIdxStore } from '../store/context';
import { Button, Tooltip } from '../ui';

const C = AWAY_ANSWER.copy;

/**
 * ticket 742: the quiet line after the app answered a question or plan while the person was away: what it chose and why, and Change,
 * which puts a message in the box (nothing is sent) to tell the agent a different choice.
 */
export function AwayChange({ sessionId, chose }: { sessionId: string; chose: string }) {
  const store = useIdxStore();
  const change = (): void => {
    store.setState((s) => ({ composerPut: { key: sessionId, text: C.changeDraft(chose), nonce: (s.composerPut?.nonce ?? 0) + 1 }, composerFocus: s.composerFocus + 1 }));
  };
  return <Button size="sm" variant="quiet" data-away-change onClick={change}>{C.change}</Button>;
}

/** The older away note, stored before the record existed (no `decision`): its line and Change. */
export function AwayChoiceRow({ part, sessionId }: { part: NoticePart & { awayChoice: NonNullable<NoticePart['awayChoice']> }; sessionId: string }) {
  return (
    <div data-away-choice className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {part.detail ? (
        <Tooltip label={part.detail} className="min-w-0">
          <span aria-description={part.detail}>{part.title}</span>
        </Tooltip>
      ) : <span className="min-w-0">{part.title}</span>}
      <AwayChange sessionId={sessionId} chose={part.awayChoice.chose} />
    </div>
  );
}
