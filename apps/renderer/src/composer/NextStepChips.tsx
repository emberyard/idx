import { NEXT_STEPS } from '#config';
import { X } from 'lucide-react';
import { cn } from '../lib/cn';

/**
 * ticket 401: the CLI's predicted next messages, one calm line above the message box (Labs ▸ Next-step chips). A click puts the text
 * in the box and focuses it; Tab in the empty box does the same for the first one (Composer). Nothing here ever sends.
 */
export function NextStepChips({ steps, onPick, onHide }: { steps: readonly string[]; onPick: (text: string) => void; onHide: () => void }) {
  if (steps.length === 0) return null;
  return (
    <div role="group" aria-label={NEXT_STEPS.copy.group} data-testid="next-steps" className="mb-2 flex min-w-0 items-center gap-2 px-1 text-xs">
      <span className="shrink-0 text-muted-foreground">{NEXT_STEPS.copy.label}</span>
      <div className="flex min-w-0 flex-1 flex-nowrap gap-1.5 overflow-x-auto scrollbar-none">
        {steps.map((text, i) => (
          <button
            key={text} type="button" data-next-step={i} title={NEXT_STEPS.copy.chipTitle(text)}
            onClick={() => onPick(text)}
            className={cn('flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-border bg-muted px-3 py-1 text-left text-foreground hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}
          >
            <span className="min-w-0 truncate">{text}</span>
            {i === 0 ? <kbd title={NEXT_STEPS.copy.tabTitle} className="shrink-0 rounded-xs border border-border px-1 text-muted-foreground">{NEXT_STEPS.copy.tabHint}</kbd> : null}
          </button>
        ))}
      </div>
      <button type="button" aria-label={NEXT_STEPS.copy.dismiss} title={NEXT_STEPS.copy.dismiss} onClick={onHide} className="shrink-0 rounded-xs p-1 text-muted-foreground hover:text-foreground">
        <X aria-hidden className="size-icon-sm" />
      </button>
    </div>
  );
}
