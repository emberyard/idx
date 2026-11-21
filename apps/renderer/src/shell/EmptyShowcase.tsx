import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * The empty state of a whole page, quiet: an icon, one headline, one line of meaning, up to four one-line benefits as plain muted lines, and one primary
 * action. Nothing invented is drawn beside it (no sample data), and every colour is a token.
 */
export function EmptyShowcase({ icon: Icon, title, meaning, benefits, action, testId }: {
  icon: LucideIcon; title: string; meaning: string; benefits: readonly { icon: LucideIcon; text: string }[]; action: ReactNode; testId?: string;
}) {
  return (
    <div data-testid={testId} data-empty-showcase className="@container flex min-h-full w-full flex-1 items-center justify-center py-10">
      <div role="status" className="flex w-full max-w-empty-showcase flex-col items-start gap-5 text-left">
        <span aria-hidden className="grid size-10 place-items-center rounded-lg bg-overlay-hover"><Icon className="size-icon-lg text-muted-foreground" /></span>
        <div className="flex flex-col gap-1.5">
          <h2 className="section-title text-pretty">{title}</h2>
          <p className="max-w-prose text-pretty type-ui text-muted-foreground">{meaning}</p>
        </div>
        <ul className="flex flex-col gap-2.5">
          {benefits.slice(0, 4).map((b) => (
            <li key={b.text} className="flex items-center gap-3 type-ui text-muted-foreground"><b.icon aria-hidden className="size-icon shrink-0 text-subtle-foreground" />{b.text}</li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-2 pt-1">{action}</div>
      </div>
    </div>
  );
}
