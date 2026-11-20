import { SENDING } from '#config';
import { Button, Kbd, Tooltip } from '../ui';

export type BlockedChoice = 'send-anyway' | 'answer-first' | 'use-as-answer' | 'skip-card';

/**
 * ticket 199: a message was typed while an approval or a question waits for an answer. The agent cannot read it until that is
 * answered, so the composer asks, in place, without taking the keyboard: ↵ again sends it anyway (nothing is approved by
 * typing), ⌃↵ dismisses the card and sends now, Esc goes back to the card. The text stays in the message box until one is picked.
 */
export function SendChoice({ question, canAnswer, mode, onPick }: {
  question: boolean;
  /** A question with a single question: the typed text can be its answer. */
  canAnswer: boolean;
  /** Which key opened it: decides which button is the one ↵ / ⌃↵ confirms. */
  mode: 'queue' | 'now';
  onPick: (choice: BlockedChoice) => void;
}) {
  const c = SENDING.blocked;
  const title = question ? c.questionTitle : c.approvalTitle;
  return (
    <div role="group" aria-label={title} data-testid="send-choice" data-mode={mode}
      className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-muted px-3 py-2 text-sm text-foreground">
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{mode === 'now' ? c.skipCardDetail : c.sendAnywayDetail}</span>
      </span>
      <span className="flex shrink-0 flex-wrap items-center gap-1.5">
        <Tooltip label={c.sendAnywayDetail}>
          <Button size="sm" variant={mode === 'queue' ? 'primary' : 'secondary'} data-choice="send-anyway" aria-description={c.sendAnywayDetail} onClick={() => onPick('send-anyway')}>
            {c.sendAnyway}<Kbd keys="enter" tone={mode === 'queue' ? 'on-primary' : 'default'} />
          </Button>
        </Tooltip>
        {canAnswer ? (
          <Tooltip label={c.useAsAnswerDetail}>
            <Button size="sm" variant="secondary" data-choice="use-as-answer" aria-description={c.useAsAnswerDetail} onClick={() => onPick('use-as-answer')}>{c.useAsAnswer}</Button>
          </Tooltip>
        ) : null}
        <Tooltip label={c.skipCardDetail}>
          <Button size="sm" variant={mode === 'now' ? 'primary' : 'secondary'} data-choice="skip-card" aria-description={c.skipCardDetail} onClick={() => onPick('skip-card')}>
            {c.skipCard}<Kbd keys="ctrl+enter" tone={mode === 'now' ? 'on-primary' : 'default'} />
          </Button>
        </Tooltip>
        <Button size="sm" variant="secondary" data-choice="answer-first" onClick={() => onPick('answer-first')}>{c.answerFirst}<Kbd keys="esc" /></Button>
      </span>
    </div>
  );
}
