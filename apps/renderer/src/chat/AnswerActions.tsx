import { APP_MEMORY, keysFor, LESSONS } from '#config';
import { BookmarkPlus, BookOpen, Check, Copy, Ellipsis, GitFork, RotateCw } from 'lucide-react';
import { useState } from 'react';
import { cn } from '../lib/cn';
import { openSaveLesson } from '../lessons/lessonsUi';
import { useLab, useSimpler } from '../store/labs';
import { usePrefs } from '../theme/prefs';
import { useActions, useIdx } from '../store/context';
import { useSessionActions } from '../store/sessionActions';
import { DropdownMenu, IconButton, type MenuEntry, Tooltip } from '../ui';
import type { Answer } from './timeline';
import { TurnFooter } from './TurnFooter';
import { useMovedUndo } from './ResultBlock';
import { REVIEW } from '@idx/protocol/config-review';
import { RotateCcw } from 'lucide-react';

/**
 * The row under a finished answer: Copy (markdown) and a More menu holding Retry (sends the prompt again as a new turn; ticket 1940),
 * Save as lesson and Fork (the whole session: the host cannot fork at a message yet). Targets are `control-sm`,
 * aligned to the prose edge. ticket 1177 T7: visible at rest on the latest answer of the chat; on earlier answers hidden until the answer is hovered or holds focus. Every button stays in
 * the tab order, so focus reveals the row.
 */
export function AnswerActions({ sessionId, answer, latest, inFlow = false, ended = false }: { sessionId: string; answer: Answer; latest: boolean; /** ticket 1579: a row follows with no person message between: keep the buttons in the flow so they never sit over it. */ inFlow?: boolean; /** ticket 1177 1b-24: the reply just finished here, so the row fades in (opacity only). */ ended?: boolean }) {
  const sa = useSessionActions();
  const actions = useActions();
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const failed = useIdx((s) => s.sessions[sessionId]?.status === 'error');
  const canFork = useIdx((s) => s.sessions[sessionId]?.providerSessionId !== undefined);
  const lessons = useLab(LESSONS.labId);
  const session = useIdx((s) => s.sessions[sessionId]);
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(answer.markdown).then(() => setCopied(true), () => setCopied(false));
  };
  const lessonsOn = lessons.allows({ projectId: session?.projectId ?? null });
  const hideRetry = failed && latest;
  const undoFiles = useMovedUndo((s) => (answer.changed ? s.open[answer.changed.messageId] : undefined));
  // The token line under answers (Settings ▸ General) holds the row open; without it an earlier answer's buttons float in the turn gap.
  const footerShown = usePrefs((p) => p.showTurnUsage) && !useSimpler() && answer.usage !== undefined;
  const more: MenuEntry[] = [
    ...(answer.promptId && !hideRetry ? [{ kind: 'item', id: 'retry', label: 'Retry', icon: RotateCw, disabled: working, ...(working ? { tooltip: 'Wait for this reply to end' } : {}),
      onSelect: () => { if (answer.promptId) void sa.retryPrompt(sessionId, answer.promptId); } } satisfies MenuEntry] : []),
    ...(undoFiles ? [{ kind: 'item', id: 'undo-files', label: REVIEW.copy.card.undoFiles, icon: RotateCcw, onSelect: undoFiles } satisfies MenuEntry] : []),
    ...(lessonsOn ? [{ kind: 'item', id: 'lesson', label: LESSONS.copy.saveAs, icon: BookmarkPlus, tooltip: LESSONS.copy.saveTip,
      onSelect: () => openSaveLesson({ sessionId, projectId: session?.projectId ?? null, cli: session?.kind ?? null, fix: answer.markdown, promptId: answer.promptId }) } satisfies MenuEntry] : []),
    { kind: 'item', id: 'remember', label: APP_MEMORY.copy.remember, icon: BookOpen, onSelect: () => actions.openRemember({ text: answer.markdown, sessionId, messageId: answer.promptId ?? null, projectId: session?.projectId ?? null, agent: session?.kind ?? null, title: session?.title ?? null }) },
    { kind: 'item', id: 'fork', label: 'Fork chat', icon: GitFork, disabled: !canFork, tooltip: canFork ? 'Fork: copy this whole chat into a new one' : 'Nothing to fork yet', ...(canFork ? { keys: keysFor('session.fork') } : {}), onSelect: () => void sa.forkSession(sessionId) },
  ];
  return (
    // Measured 21 Nov: an earlier answer's hidden buttons held a row of space between turns (60 px against the reference's 42). Without a
    // footer they now sit over the gap under the answer and take no room; the latest answer keeps them in the flow.
    <div data-answer-actions className={cn('flex min-w-0 items-center gap-2', !latest && !footerShown && !inFlow && !answer.modelNote ? 'absolute left-0 top-full layer-sticky' : 'mt-1', ended && 'animate-footer-in')}>
      {/* ticket 381: the buttons' tips open BELOW the row: above it they sat on the answer text being read. */}
      {/* ticket 187: the footer is always visible; only the buttons wait for hover or focus (except on the latest answer). */}
      {answer.usage ? <TurnFooter sessionId={sessionId} usage={answer.usage} sameModel={answer.sameModel === true} omitTime={answer.timeShown === true} className="min-w-0 truncate" /> : null}
      {answer.modelNote ? <span data-model-moved className="type-meta min-w-0 truncate text-subtle-foreground">{answer.modelNote}</span> : null}
      <div role="group" aria-label="Answer actions"
        data-latest={latest || undefined}
        data-reveal="" data-shown={latest ? '' : undefined} className="flex shrink-0 items-center gap-1">
        <Tooltip side="bottom" label={copied ? 'Copied' : 'Copy answer'} keys={keysFor('answer.copy')}>
          <IconButton label="Copy answer" size="sm" variant="quiet" onClick={copy} onBlur={() => setCopied(false)}>
            {copied ? <Check /> : <Copy />}
          </IconButton>
        </Tooltip>
        <DropdownMenu label="More answer actions" align="end" descriptions="tooltip" entries={more}
          trigger={(p) => <Tooltip side="bottom" label="More"><IconButton {...p} label="More answer actions" size="sm" variant="quiet"><Ellipsis /></IconButton></Tooltip>} />
      </div>
    </div>
  );
}
