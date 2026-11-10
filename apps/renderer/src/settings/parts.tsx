import { SIMPLER } from '#config';
import { ChevronRight } from 'lucide-react';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { cn } from '../lib/cn';
import { useFoldWanted } from './reveal';

/** true when the page is narrower than `LAYOUT.settingsSplitMinWidth` — rows stack (one column). */
export const StackContext = createContext(false);

/** The reason sits on its own line, the full width of the row, so a wide control never cuts the sentence. */
function Description({ text }: { text: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (typeof text !== 'string') {
    return <p className="text-pretty text-xs text-muted-foreground has-[.sr-only]:sr-only">{text}</p>;
  }
  return (
    // ticket 926: a description keeps a readable line on a 4K Settings page (it ran to about 200 characters).
    <div className="max-w-(--idx-size-prose-measure) text-xs break-words text-muted-foreground">
      <p className={open ? 'text-pretty' : 'line-clamp-3 text-pretty'}>{text}</p>
      {text.length > SIMPLER.copy.descriptionClamp ? (
        <button type="button" className="mt-0.5 inline-flex min-h-control-xs items-center font-medium text-foreground hover:text-foreground" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? SIMPLER.copy.less : SIMPLER.copy.more}
        </button>
      ) : null}
    </div>
  );
}

export function Row({ label, description, compact = false, wide = false, children }: { label: string; description?: ReactNode | undefined; compact?: boolean; /** A wide choice (five segments) sits under the label, like an iOS grouped control, even on a roomy page. */ wide?: boolean; children: ReactNode }) {
  const stack = useContext(StackContext) || wide;
  return (
    // ticket 935: `data-setting-label` is what Settings search and ⌘K find the row by (settingsIndex.ts).
    <div data-row-layout={stack ? 'stack' : 'split'} data-settings-row data-setting-label={label}
      className={cn('group/sw flex gap-6 border-b border-border/70 px-4 last:border-b-0', compact ? 'min-h-row-slim py-1.5' : 'min-h-12 py-2',
        stack ? 'flex-col items-start gap-2' : 'flex-wrap items-center gap-y-2')}>
      {/* ticket 218: wide controls (the Display size choices) drop under their label when they do not fit beside it. */}
      <div className={cn(stack ? 'w-full min-w-0' : 'min-w-row-label-min flex-1')}>
        <p className="text-sm font-normal text-foreground">{label}</p>
        {description ? <Description text={description} /> : null}
      </div>
      {children}
    </div>
  );
}
/** A titled block of a settings page (the Diagnostics sections). */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="flex flex-col gap-2"><h2 className="section-title">{title}</h2>{children}</section>;
}
export const Card = ({ children }: { children: ReactNode }) => <div className="rounded-lg border border-border bg-card">{children}</div>;

/**
 * ticket 737 (Simpler layout): the rows whose default suits most days, folded at the end of a card. Closed by default; the rows inside keep
 * their own Reset. `data-advanced` marks what the settings budget (SIMPLER.maxVisibleRows) does not count.
 */
export function Advanced({ id, label, hint, children }: { id: string; label?: string | undefined; hint?: string | undefined; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  // ticket 935: a search result inside the fold opens it.
  const wanted = useFoldWanted(id);
  useEffect(() => { if (wanted) setOpen(true); }, [wanted]);
  return (
    <div data-advanced={id} className="border-t border-border first:border-t-0">
      <button type="button" aria-expanded={open} data-advanced-toggle={id} onClick={() => setOpen(!open)}
        className="flex min-h-row-slim w-full items-start gap-2 px-4 py-2 text-left text-sm font-medium text-muted-foreground transition-quick hover:text-foreground">
        <ChevronRight aria-hidden className={cn('mt-0.5 size-icon-sm transition-quick', open && 'rotate-90')} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span>{label ?? SIMPLER.copy.advanced}</span>
          <span className="text-xs font-normal leading-snug">{hint ?? SIMPLER.copy.advancedHint}</span>
        </span>
      </button>
      {open ? <div data-advanced-rows={id} className="border-t border-border">{children}</div> : null}
    </div>
  );
}
