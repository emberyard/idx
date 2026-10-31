import { createContext, type ReactNode, useContext } from 'react';
import { cn } from '../lib/cn';

/** true when the page is narrower than `LAYOUT.settingsSplitMinWidth` — rows stack (one column). */
export const StackContext = createContext(false);

/** Two columns (label · control) on a roomy page; one column (control under its label) on a narrow one. */
export function Row({ label, description, compact = false, children }: { label: string; description?: ReactNode | undefined; compact?: boolean; children: ReactNode }) {
  const stack = useContext(StackContext);
  return (
    <div data-row-layout={stack ? 'stack' : 'split'}
      className={cn('flex gap-4 border-b border-border px-4 last:border-b-0', compact ? 'min-h-row-slim py-1.5' : 'min-h-session-card py-3',
        stack ? 'flex-col items-start gap-2' : 'flex-wrap items-center gap-y-2')}>
      {/* ticket 218: wide controls (the Display size choices) drop under their label when they do not fit beside it. */}
      <div className={cn(stack ? 'w-full min-w-0' : 'min-w-row-label-min flex-1')}>
        <p className="text-sm font-medium">{label}</p>
        {description ? <p className="text-xs break-words text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </div>
  );
}
/** A titled block of a settings page (the Diagnostics sections). */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="flex flex-col gap-2"><h2 className="section-title">{title}</h2>{children}</section>;
}
export const Card = ({ children }: { children: ReactNode }) => <div className="rounded-xl border border-border bg-card">{children}</div>;
