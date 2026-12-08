import { NEXT_STEPS } from '#config';
import { X } from 'lucide-react';
import { Button, IconButton, Tooltip } from '../ui';
import { cn } from '../lib/cn';

/**
 * ticket 401: the CLI's predicted next messages, one calm line above the message box (Labs ▸ Next-step chips). A click puts the text
 * in the box and focuses it; Tab in the empty box does the same for the first one (Composer). Nothing here ever sends.
 */
export function NextStepChips({ steps, onPick, onHide, inline = false }: { steps: readonly string[]; onPick: (text: string) => void; onHide: () => void; /** ticket 1655: shares one strip with the job line in a short window. */ inline?: boolean }) {
  if (steps.length === 0) return null;
  return (
    <div data-reveal-group="" role="group" aria-label={NEXT_STEPS.copy.group} data-testid="next-steps" className={cn('group/next flex min-w-0 items-center gap-2 px-1 text-xs', inline ? 'flex-1' : 'mb-2')}>
      <span className="shrink-0 text-muted-foreground">{NEXT_STEPS.copy.label}</span>
      <div className="flex min-w-0 flex-nowrap gap-2 overflow-x-auto scrollbar-none">
        {steps.map((text, i) => (
          <Tooltip key={text} label={NEXT_STEPS.copy.chipTitle(text)} className="min-w-0 max-w-full">
          <Button variant="quiet" size="sm" data-next-step={i} aria-description={NEXT_STEPS.copy.chipTitle(text)}
            onClick={() => onPick(text)} className="flex min-w-0 max-w-full items-center gap-2 text-left text-foreground">
            <span className="min-w-0 truncate">{text}</span>
            {i === 0 ? (
              <Tooltip label={NEXT_STEPS.copy.tabTitle}>
                <kbd aria-description={NEXT_STEPS.copy.tabTitle} className="shrink-0 rounded-sm border border-border px-1 text-muted-foreground">{NEXT_STEPS.copy.tabHint}</kbd>
              </Tooltip>
            ) : null}
          </Button>
          </Tooltip>
        ))}
      </div>
      {/* ticket 1177 T14: the dismiss button sits right after the chips and shows on hover or focus only (opacity, so the line never reflows). */}
      <Tooltip label={NEXT_STEPS.copy.dismiss}>
        <IconButton data-reveal="" label={NEXT_STEPS.copy.dismiss} size="xs" variant="quiet" onClick={onHide} className="shrink-0"><X /></IconButton>
      </Tooltip>
    </div>
  );
}
