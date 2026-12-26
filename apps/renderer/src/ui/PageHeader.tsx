import type { ReactNode } from 'react';
import { cn } from '../lib/cn';

export interface PageHeaderProps {
  title: string;
  /** One quiet line under the title. */
  description?: ReactNode;
  /** Buttons on the right. */
  actions?: ReactNode;
  /** Tabs sit below the title row. */
  tabs?: ReactNode;
  testId?: string | undefined;
  className?: string | undefined;
}

/**
 * ticket 1806: the one header of every page (Home, Projects, Activity, Memory, Scheduled, Outputs, All chats, Running): the title and its one-line
 * description on the left, the actions on the right, tabs below. The same x position and size everywhere; a page never lays out its own title row.
 */
export function PageHeader({ title, description, actions, tabs, testId, className }: PageHeaderProps) {
  return (
    <header data-kit="page-header" data-testid={testId} className={cn('flex flex-col gap-3', className)}>
      <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-2">
        <div className="mr-auto flex min-w-0 flex-col gap-1">
          <h1 className="section-title">{title}</h1>
          {description ? <div data-page-description className="type-meta text-muted-foreground">{description}</div> : null}
        </div>
        {actions ? <div data-page-actions className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {tabs}
    </header>
  );
}
