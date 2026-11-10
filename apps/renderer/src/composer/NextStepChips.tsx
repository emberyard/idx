import { NEXT_STEPS } from '#config';
import { X } from 'lucide-react';
import { IconButton, Tooltip } from '../ui';
import { cn } from '../lib/cn';

/**
 * ticket 401: the CLI's predicted next messages, one calm line above the message box (Labs ▸ Next-step chips). A click puts the text
 * in the box and focuses it; Tab in the empty box does the same for the first one (Composer). Nothing here ever sends.
 */
export function NextStepChips({ steps, onPick, onHide }: { steps: readonly string[]; onPick: (text: string) => void; onHide: () => void }) {
  if (steps.length === 0) return null;
  return (
    <div role="group" aria-label={NEXT_STEPS.copy.group} data-testid="next-steps" className="group/next mb-2 flex min-w-0 items-center gap-2 px-1 text-xs">
      <span className="shrink-0 text-muted-foreground">{NEXT_STEPS.copy.label}</span>
      <div className="flex min-w-0 flex-nowrap gap-2 overflow-x-auto scrollbar-none">
        {steps.map((text, i) => (
          <button
            key={text} type="button" data-next-step={i} title={NEXT_STEPS.copy.chipTitle(text)}
            onClick={() => onPick(text)}
            className={cn('flex h-control-sm min-w-0 max-w-full items-center gap-2 rounded-md border border-border bg-muted px-3 text-left text-foreground hover:bg-hover focus-ring')}
          >
            <span className="min-w-0 truncate">{text}</span>
            {i === 0 ? <kbd title={NEXT_STEPS.copy.tabTitle} className="shrink-0 rounded-xs border border-border px-1 text-muted-foreground">{NEXT_STEPS.copy.tabHint}</kbd> : null}
          </button>
        ))}
      </div>
      {/* ticket 1177 T14: the dismiss button sits right after the chips and shows on hover or focus only (opacity, so the line never reflows). */}
      <Tooltip label={NEXT_STEPS.copy.dismiss}>
        <IconButton label={NEXT_STEPS.copy.dismiss} size="xs" variant="ghost-muted" onClick={onHide} className="shrink-0 opacity-0 group-focus-within/next:opacity-100 group-hover/next:opacity-100"><X /></IconButton>
      </Tooltip>
    </div>
  );
}
