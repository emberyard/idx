import { SENDING, STOPPED_ASK } from '#config';
import { X } from 'lucide-react';
import { Button, IconButton, Kbd, Tooltip } from '../ui';

export type BlockedChoice = 'send-anyway' | 'answer-first' | 'use-as-answer' | 'skip-card';

/**
 * ticket 199: a message was typed while an approval or a question waits for an answer. The agent cannot read it until that is
 * answered, so the composer asks, in place, without taking the keyboard: ↵ again sends it anyway (nothing is approved by
 * typing), ⌃↵ dismisses the card and sends now (where the agent can), Esc goes back to the card. The text stays in the message box until one is picked.
 */
export function SendChoice({ question, canAnswer, canSkip, mode, enterSkips = false, stopped = false, onPick }: {
  question: boolean;
  /** A question with a single question: the typed text can be its answer. */
  canAnswer: boolean;
  /** ticket 1969: this agent can dismiss a waiting card and read the message now (SENDING.blocked.skipClis). */
  canSkip: boolean;
  /** Which key opened it: decides which button is the one ↵ / ⌃↵ confirms. */
  mode: 'queue' | 'now';
  /** ticket 1407: a question waits, so Enter (not only ⌃↵) confirms Skip the card and send now; Send anyway has no key. */
  enterSkips?: boolean;
  /** ticket 2032: the chat behind the card is not running: nothing can wait for an answer, the message starts it again and the card closes. */
  stopped?: boolean;
  onPick: (choice: BlockedChoice) => void;
}) {
  const c = SENDING.blocked;
  const title = question ? c.questionTitle : c.approvalTitle;
  const anyway = stopped ? { label: STOPPED_ASK.copy.send, detail: STOPPED_ASK.copy.sendNote } : { label: c.sendAnyway, detail: c.sendAnywayDetail };
  return (
    <div role="group" aria-label={title} data-testid="send-choice" data-mode={mode}
      className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-muted px-3 py-2 text-sm text-foreground">
      {/* ticket 1407: the words keep a readable width; the buttons wrap below them in a narrow window (they were crushing it to one word a line). */}
      <span className="min-w-0 flex-1 basis-64">
        <span className="block font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{mode === 'now' ? c.skipCardDetail : anyway.detail}</span>
      </span>
      <span className="flex flex-wrap items-center gap-1.5">
        {/* ticket 2003: a typed reply to one question that can be skipped has two ways to go: the answer, or a new instruction. */}
        {enterSkips && (canAnswer || stopped) ? null : (
          <Tooltip label={anyway.detail}>
            <Button size="sm" variant={mode === 'queue' ? 'primary' : 'secondary'} data-choice="send-anyway" data-enter={enterSkips ? undefined : 'true'} aria-description={anyway.detail} onClick={() => onPick('send-anyway')}>
              {anyway.label}{enterSkips ? null : <Kbd keys="enter" tone={mode === 'queue' ? 'on-primary' : 'default'} />}
            </Button>
          </Tooltip>
        )}
        {canAnswer ? (
          <Tooltip label={c.useAsAnswerDetail}>
            <Button size="sm" variant="secondary" data-choice="use-as-answer" aria-description={c.useAsAnswerDetail} onClick={() => onPick('use-as-answer')}>{c.useAsAnswer}</Button>
          </Tooltip>
        ) : null}
        {canSkip ? (
          <Tooltip label={c.skipCardDetail}>
            <Button size="sm" variant={mode === 'now' ? 'primary' : 'secondary'} data-choice="skip-card" data-enter={enterSkips ? 'true' : undefined} aria-description={c.skipCardDetail} onClick={() => onPick('skip-card')}>
              {question ? c.dontAnswer : c.skipCard}<Kbd keys={enterSkips ? 'enter' : 'ctrl+enter'} tone={mode === 'now' ? 'on-primary' : 'default'} />
            </Button>
          </Tooltip>
        ) : null}
        <Tooltip label={c.answerFirst} keys="esc">
          <IconButton size="xs" variant="quiet" label={c.answerFirst} data-choice="answer-first" onClick={() => onPick('answer-first')}><X /></IconButton>
        </Tooltip>
      </span>
    </div>
  );
}
