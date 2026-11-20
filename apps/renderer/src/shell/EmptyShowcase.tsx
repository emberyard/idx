import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * ticket 1259 (large display): the empty state of a whole page. One headline, one line of meaning, up to four one-line benefits, one primary
 * action, and, beside them on a wide page, a small example of the page in use (invented content, drawn with the app's own surfaces and inert:
 * `aria-hidden`, nothing in it can be clicked). On a narrow page the example steps aside and the text block stays centred.
 */
export function EmptyShowcase({ icon: Icon, title, meaning, benefits, action, example, testId }: {
  icon: LucideIcon; title: string; meaning: string; benefits: readonly { icon: LucideIcon; text: string }[]; action: ReactNode; example: ReactNode; testId?: string;
}) {
  return (
    <div data-testid={testId} data-empty-showcase className="@container flex min-h-full w-full flex-1 items-center justify-center py-10">
      <div role="status" className="grid w-full max-w-empty-showcase grid-cols-1 items-center gap-12 @5xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col items-start gap-5 text-left">
          <span aria-hidden className="grid size-10 place-items-center rounded-lg bg-overlay-hover"><Icon className="size-icon-lg text-muted-foreground" /></span>
          <div className="flex flex-col gap-1.5">
            <h2 className="section-title text-pretty">{title}</h2>
            <p className="max-w-prose text-pretty type-ui text-muted-foreground">{meaning}</p>
          </div>
          <ul className="flex flex-col gap-2.5">
            {benefits.slice(0, 4).map((b) => (
              <li key={b.text} className="flex items-center gap-3 type-ui text-foreground"><b.icon aria-hidden className="size-icon shrink-0 text-muted-foreground" />{b.text}</li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2 pt-1">{action}</div>
        </div>
        <div aria-hidden data-empty-example className="pointer-events-none hidden min-w-0 select-none rounded-xl border border-border bg-well p-5 @5xl:block">
          {example}
        </div>
      </div>
    </div>
  );
}
