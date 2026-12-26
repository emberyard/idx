import { CircleHelp, Clock, OctagonAlert, TriangleAlert, type LucideIcon } from 'lucide-react';
import { createContext, type KeyboardEvent, type MouseEvent, type ReactNode, useContext, useEffect, useRef } from 'react';
import { useIdx } from '../store/context';
import { placeOf, sessionLabel } from '../store/selectors';
import { wholeTitle } from '../sidebar/displayedTitle';
import type { Session } from '../host/rpc';
import { HOME_PAGE } from '@idx/protocol/config-home';
import { cn } from '../lib/cn';
import { isContextMenuKey } from '../lib/dom';
import { IconButton, type MenuEntry, TextLink, Tooltip } from '../ui';
import { railProps, type RailTone } from '../ui/attentionVisual';
import { MoreIcon } from '../ui/icons';

const C = HOME_PAGE.copy;

/** The page's one row menu (InboxMenu): a row only says where it opens and what it adds. */
export type OpenRowMenu = (at: HTMLElement, sessionId: string, own?: readonly MenuEntry[]) => void;
export const RowMenuContext = createContext<OpenRowMenu | null>(null);

/** The buttons of a row stand closer while the reader is open beside the list. */
export const BesideContext = createContext(false);

export interface InboxRowProps {
  testId: string; sessionId: string;
  /** The state's mark, 12 px. */
  mark?: ReactNode;
  rail?: RailTone | undefined;
  title: string;
  /** Said on hover with the title: when, where, what it is doing. */
  hover?: string | undefined;
  /** Runs on after the title, quiet ("· field-notes"). */
  after?: string | undefined;
  /** The second line, and what an answer in progress says under it. */
  children?: ReactNode;
  /** An age, or how the checks ended. */
  end?: ReactNode;
  answers?: ReactNode;
  /** A row with a check at its end is a little taller. */
  roomy?: boolean;
  /** The rows of this row's menu that no other row has. With `more` they stand behind a button; every row has the menu on right-click. */
  own?: readonly MenuEntry[] | undefined;
  more?: boolean;
  selected?: boolean;
  /** A click (`key`: from the keyboard) picks the row: its chat opens beside the list, or in its place where there is no room. */
  onPick(key: boolean): void;
  data?: Readonly<Record<`data-${string}`, string | boolean | undefined>>;
}

/**
 * ticket 2035: the ONE row of the Inbox, for a request, a question, a failure, a finished result and a working chat alike: the state's mark, the chat's
 * whole name, one line of what it waits for, then the age (or the checks) and the answers at the right, in the same two columns on every row. Names and commands wrap; nothing is cut.
 */
export function InboxRow({ testId, sessionId, mark, rail, title, hover, after, children, end, answers, roomy = false, own, more = false, selected = false, onPick, data }: InboxRowProps) {
  const menu = useContext(RowMenuContext);
  const beside = useContext(BesideContext);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { if (selected) root.current?.scrollIntoView({ block: 'nearest' }); }, [selected]);
  const two = children !== undefined && children !== null;
  const press = (e: MouseEvent<HTMLDivElement>): void => {
    const inner = (e.target as Element).closest('button, a, input, textarea, select, [role="menu"]');
    if (inner && !inner.hasAttribute('data-row-open')) return;
    if ((window.getSelection()?.toString() ?? '') !== '' && e.detail > 0 && !inner) return; // words of the command were just selected
    onPick(e.detail === 0);
  };
  const open = (at: HTMLElement): void => menu?.(at, sessionId, own);
  return (
    <div ref={root} data-inbox-line data-testid={testId} data-session={sessionId} data-selected={selected || undefined} {...data} {...railProps(rail)}
      onClick={press}
      onContextMenu={(e) => { if (!menu) return; e.preventDefault(); open(e.currentTarget); }}
      onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => { if (menu && isContextMenuKey(e)) { e.preventDefault(); open(e.currentTarget); } }}
      className={cn('grid cursor-pointer items-center rounded-md px-2 transition-quick hover:bg-hover', beside ? 'grid-cols-[var(--idx-size-icon-status)_minmax(0,1fr)_auto_auto] gap-x-1.5' : 'grid-cols-[var(--idx-size-icon-status)_minmax(0,1fr)_auto_minmax(--spacing(36),auto)] gap-x-2',
        two ? 'min-h-11 py-1.25' : cn(roomy ? 'min-h-7.5' : 'min-h-control-sm', 'py-1'), selected && 'bg-overlay-selected hover:bg-overlay-selected')}>
      <span data-row-mark-slot className={cn('flex h-4.5 items-center justify-center', two && 'self-start')}>{mark}</span>
      <div className="flex min-w-0 flex-col">
        <Tooltip bare label={hover ?? ''} className="min-w-0">
          <TextLink tone="inherit" data-row-open data-testid="row-title" aria-current={selected || undefined} className="block w-full min-w-0 row-title wrap-anywhere text-foreground no-underline">
            <span data-testid="row-chat">{title}</span>{after ? <>{' '}<span data-row-after className="type-meta text-subtle-foreground">· {after}</span></> : null}
          </TextLink>
        </Tooltip>
        {children}
      </div>
      <span data-row-end className={cn('flex items-center justify-end whitespace-nowrap type-caption font-normal! tabular-nums', selected ? 'text-muted-foreground' : 'text-subtle-foreground')}>{end}</span>
      <span data-row-answers data-answer-row className={cn('flex items-center justify-end', beside ? 'gap-1' : 'gap-2')}>
        {answers}
        {more ? <Tooltip label={C.menu}><IconButton size="sm" variant="quiet" label={C.menu} data-row-menu aria-haspopup="menu" onClick={(e) => open(e.currentTarget)}><MoreIcon aria-hidden /></IconButton></Tooltip> : null}
      </span>
    </div>
  );
}

/** The second line: words that wrap, in the quiet ink. */
export function RowLine({ children, testId = 'row-line' }: { children: ReactNode; testId?: string }) {
  return <span data-testid={testId} className="min-w-0 type-meta wrap-anywhere text-subtle-foreground in-data-[selected]:text-muted-foreground">{children}</span>;
}

const KIND_ICON = { ask: CircleHelp, clock: Clock, failed: OctagonAlert, waits: TriangleAlert } as const satisfies Record<string, LucideIcon>;
/** What kind of wait it is, first on the line: its icon and its word. Red only for a failure. */
export function RowKind({ icon, word }: { icon: keyof typeof KIND_ICON; word: string }) {
  const Icon = KIND_ICON[icon];
  return <span data-testid="row-kind" className={cn('inline-flex items-center gap-1 align-bottom row-kind', icon === 'failed' ? 'text-danger-text' : 'text-attn-text')}><Icon aria-hidden className="size-icon-status shrink-0" />{word}</span>;
}

/** The parts of a line, joined by a middle dot; empty ones are left out. */
export function Joined({ parts }: { parts: readonly (ReactNode | null | undefined | false)[] }) {
  const kept = parts.filter((p) => p !== null && p !== undefined && p !== false && p !== '');
  return <>{kept.map((p, i) => <span key={i}>{i > 0 ? ' · ' : null}{p}</span>)}</>;
}

/** A group's head: its name, how many, and what can be done with all of them. With `onFold` a press on the name folds the group away again. */
export function GroupHead({ id, label, count, onFold, children }: { id: string; label: string; count: number; onFold?: () => void; children?: ReactNode }) {
  return (
    <div className="flex min-h-7.5 items-center gap-2 pl-2">
      <h2 data-testid={`home-head-${id}`} className="flex items-baseline gap-2 group-label text-subtle-foreground">
        {onFold ? <Tooltip label={C.less}><TextLink tone="inherit" data-testid={`home-fold-${id}`} aria-expanded onClick={onFold} className="my-0 group-title text-foreground no-underline">{label}</TextLink></Tooltip> : <span className="group-title text-foreground">{label}</span>}<span data-testid={`home-count-${id}`} className="font-normal tabular-nums">{count}</span>
      </h2>
      <span className="ml-auto flex items-center gap-2">{children}</span>
    </div>
  );
}

/** A chat's name, whole: a stored name that was cut gives way to the full one. */
export const rowTitle = (x: Session): string => wholeTitle(x, sessionLabel(x));

/** Where a chat lives, as a row says it. */
export function usePlace(projectId: string | null): string {
  return useIdx((s) => placeOf(projectId ? s.projects[projectId] : undefined)) || C.noProject;
}
