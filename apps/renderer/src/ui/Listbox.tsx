import { MENUS } from '#config';
import { type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react';
import { cn } from '../lib/cn';
import { Badge } from './Badge';
import { Kbd } from './Kbd';
import { ModelNameEnd } from './ModelName';
import { Tooltip } from './Tooltip';

export interface ListboxOption { id: string; label: string; description?: string; /** ticket 1327: a second line under the label (a search hit's matching text), with its own [start, length] highlights. The row is two lines tall; `marks` then belong to this line's owner. */ second?: { text: string; marks?: ReadonlyArray<readonly [number, number]>; /** ticket 1379: wrap the whole line (a long name opened for the keyboard) instead of cutting it. */ wrap?: boolean }; icon?: ReactNode; keys?: string; group?: string; /** ticket 174: a small tag after the label (e.g. Archived). */ tag?: string; /** ticket 529: dimmed, with its reason in `description`; choosing it does nothing. */ disabled?: boolean; /** ticket 700: [start, length] ranges of `label` drawn as highlighted matches. */ marks?: ReadonlyArray<readonly [number, number]>; /** ticket 712: a small mark right after the label (a chat's mark). */ trail?: ReactNode; /** Fixed cells between the label and `meta` (the palette's project column and agent mark), so every row of a kind lines up. */ aside?: ReactNode; /** ticket 1770: a quiet muted suffix right after the label (the palette's project name); it gives way before the label does. */ suffix?: ReactNode; /** ticket 935: right-aligned, after the description: a time or a value, the same on every row of a kind. */ meta?: ReactNode; /** ticket 1370: the label is a model name: cut in the middle with its tag kept (`ModelName`), the search's letters marked. */ fit?: 'model'; /** ticket 1370: the app tooltip on the label (hover, and while the keyboard is on the row when the list says `tipActive`). */ tip?: string; /** ticket 2043: a short muted line that does something ("Show N more"), not a result. `first` stands a gap below the results, `next` follows another quiet line. */ quiet?: 'first' | 'next'; /** ticket 2043: the label is never cut: it takes the lines it needs, `trail` and `tag` follow its last word, `aside` and `meta` stay in their columns. */ wrap?: boolean }

function enabledIds(options: readonly ListboxOption[]): string[] {
  return options.filter((o) => !o.disabled).map((o) => o.id);
}

export function moveActive(options: readonly ListboxOption[], activeId: string | null, delta: number): string | null {
  const ids = enabledIds(options);
  if (ids.length === 0) return null;
  const i = ids.indexOf(activeId ?? '');
  const next = i === -1 ? (delta > 0 ? 0 : ids.length - 1) : (i + delta + ids.length) % ids.length;
  return ids[next] ?? null;
}
/** PageUp/PageDown (`delta` = ±1 page) and Home/End (`to`): clamped, never wrapping. */
export function jumpActive(options: readonly ListboxOption[], activeId: string | null, move: 'pageUp' | 'pageDown' | 'first' | 'last'): string | null {
  const ids = enabledIds(options);
  if (ids.length === 0) return null;
  const last = ids.length - 1;
  const at = ids.indexOf(activeId ?? '');
  const i = at === -1 ? 0 : at;
  const next = move === 'first' ? 0 : move === 'last' ? last : move === 'pageDown' ? Math.min(last, i + MENUS.pageStep) : Math.max(0, i - MENUS.pageStep);
  return ids[next] ?? null;
}
export const optionDomId = (listId: string, optionId: string) => `${listId}-opt-${optionId}`;

export interface ListboxProps {
  id: string;
  label: string;
  options: readonly ListboxOption[];
  activeId: string | null;
  onActiveChange: (id: string) => void;
  onSelect: (id: string) => void;
  emptyText: string;
  /** ticket 1327: a row's label takes the whole row before it is cut; the description gets what is left (the search palette). Without it the label stops at three fifths. */
  titleFirst?: boolean;
  className?: string;
  /** Set when this list itself is focused (a time list). Omit it and focus stays on the owner, as `Select` does. */
  tabIndex?: number;
  /** ticket 1370: the typed search, for the marks on `fit: 'model'` labels. */
  query?: string | undefined;
  /** ticket 1370: each group heading carries its number of rows. */
  groupCounts?: boolean;
  /** ticket 1370: the active row's `tip` is shown (the keyboard moved onto it). */
  tipActive?: boolean;
  /** ticket 1370: a small action at the end of a group heading (the model picker's Hide this provider). */
  groupAction?: ((group: string) => ReactNode) | undefined;
  /** ticket 1573: a small mark before a group heading (the model picker's agent mark). */
  groupIcon?: ((group: string) => ReactNode) | undefined;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  /** ticket 2043: how the group headings are set (the search palette). */
  headingClassName?: string | undefined;
}

/**
 * ticket 1175 (polish X12): the active option is the `overlay-selected` fill, with no outline box; its radius is the container's minus the list padding
 * (a 4 px list in a 12 px menu gives 8; the palette's 8 px list in a 16 px dialog gives 8). Disabled is the shared disabled opacity.
 * Focus stays in the owning input (aria-activedescendant); this only renders + handles pointer. Icons are muted and icon-sized unless
 * they bring their own colour or size (ticket 935: a status mark keeps its colour, so Needs you reads as Needs you).
 */
/** ticket 1164: one variant, the picker (a search box over it is the owner's own input; the list is the same). */
export const LISTBOX_VARIANTS = ['picker'] as const;
export const LISTBOX_SIZE_TOKENS = { md: 'menu-item' } as const;
export function Listbox({ id, label, options, activeId, onActiveChange, onSelect, emptyText, titleFirst = false, className, tabIndex, onKeyDown, query, groupCounts = false, tipActive = false, groupAction, groupIcon, headingClassName }: ListboxProps) {
  // The description starts from nothing and grows into what the label leaves; it gives way first.
  const descClass = titleFirst ? 'min-w-0 grow shrink-[999] basis-0 truncate text-xs text-muted-foreground' : 'min-w-0 flex-1 truncate text-xs text-muted-foreground';
  // Keep the active option visible when the list scrolls inside its container (arrows, paging).
  useEffect(() => {
    if (activeId === null) return;
    document.getElementById(optionDomId(id, activeId))?.scrollIntoView?.({ block: 'nearest' });
  }, [id, activeId]);
  // ticket 1388: a list that scrolls under a still pointer makes the browser send a mouse move with the SAME position: that is the rows moving, not
  // the person, so the highlight stays. Only a move to another position counts.
  const lastPointer = useRef<string | null>(null);
  const pointerMoved = (e: { clientX: number; clientY: number }): boolean => {
    const at = `${e.clientX},${e.clientY}`;
    if (at === lastPointer.current) return false;
    lastPointer.current = at;
    return true;
  };
  const owned = tabIndex !== undefined;
  const rootClass = cn('flex flex-col p-1', owned && 'focus-ring', className);
  const activeDesc = owned && activeId !== null ? optionDomId(id, activeId) : undefined;
  if (options.length === 0) {
    return (
      <div id={id} role="listbox" aria-label={label} tabIndex={tabIndex} onKeyDown={onKeyDown} aria-activedescendant={activeDesc} data-kit="listbox" data-variant="picker" className={rootClass}>
        <p role="status" className="px-3 py-4 text-center text-sm text-muted-foreground">{emptyText}</p>
      </div>
    );
  }
  const groups = [...new Set(options.map((o) => o.group ?? ''))];
  return (
    <div id={id} role="listbox" aria-label={label} tabIndex={tabIndex} onKeyDown={onKeyDown} aria-activedescendant={activeDesc} data-kit="listbox" data-variant="picker" className={rootClass}>
      {groups.map((g) => (
        <div key={g || 'default'} role="group" aria-label={g || label}>
          {g ? <div className={cn('flex items-baseline gap-2 px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground', headingClassName)}>{groupIcon?.(g) ?? null}<span className="min-w-0 truncate">{g}</span>{groupCounts ? <span data-group-count className="ml-auto shrink-0 font-normal tabular-nums text-subtle-foreground">{options.filter((o) => (o.group ?? '') === g).length}</span> : null}{groupAction ? <span className={cn('shrink-0', !groupCounts && 'ml-auto')}>{groupAction(g)}</span> : null}</div> : null}
          {options.filter((o) => (o.group ?? '') === g).map((o) => (
            <div
              key={o.id}
              id={optionDomId(id, o.id)}
              role="option"
              aria-selected={o.id === activeId}
              aria-disabled={o.disabled || undefined}
              onMouseMove={(e) => { if (!o.disabled && pointerMoved(e) && o.id !== activeId) onActiveChange(o.id); }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { if (!o.disabled) onSelect(o.id); }}
              data-two-line={o.second ? true : undefined}
              data-wrap={o.wrap || undefined}
              className={cn("group/opt flex min-h-menu-item cursor-default items-center gap-2 rounded-md px-2 py-1 text-sm aria-selected:bg-overlay-selected aria-disabled:opacity-(--idx-effect-disabled-opacity) data-two-line:items-start data-two-line:py-1.5 [&_svg:not([class*='size-'])]:size-icon [&_svg:not([class*='text-'])]:text-muted-foreground",
                o.quiet && 'min-h-0 py-0 text-caption leading-4 text-muted-foreground', o.quiet === 'first' && 'mt-2',
                o.wrap && 'py-1.25 data-two-line:min-h-12 data-two-line:items-center data-two-line:py-1.25 [&_mark]:bg-transparent [&_[data-option-second]_mark]:font-semibold')}
            >
              {o.icon}
              {o.wrap ? (
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="type-ui min-w-0 [overflow-wrap:anywhere]">
                    <span data-option-title>{o.marks && o.marks.length > 0 ? <Marked text={o.label} marks={o.marks} /> : o.label}</span>
                    {o.trail ? <> {o.trail}</> : null}
                    {o.tag ? <> <Badge>{o.tag}</Badge></> : null}
                  </span>
                  {o.description ? <span className="min-w-0 truncate type-meta text-muted-foreground">{o.description}</span> : null}
                  {o.second ? <span data-option-second className="min-w-0 truncate type-meta text-subtle-foreground group-aria-selected/opt:text-muted-foreground">{o.second.marks && o.second.marks.length > 0 ? <Marked text={o.second.text} marks={o.second.marks} /> : o.second.text}</span> : null}
                </span>
              ) : o.second ? (
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex min-w-0 items-center gap-2">
                    {titleOf(o, query, o.description || o.suffix ? 'min-w-0 truncate' : 'min-w-0 flex-1 truncate', tipActive && o.id === activeId)}
                    {o.trail}
                    {o.tag ? <Badge>{o.tag}</Badge> : null}
                    {o.description ? <span className={descClass}>{o.description}</span> : null}
                    {o.suffix ? <span className={cn(descClass, 'ml-0')}>{o.suffix}</span> : null}
                  </span>
                  <span data-option-second className={cn('min-w-0 text-xs text-muted-foreground', o.second.wrap ? 'break-all' : 'truncate')}>{o.second.marks && o.second.marks.length > 0 ? <Marked text={o.second.text} marks={o.second.marks} /> : o.second.text}</span>
                </span>
              ) : o.fit === 'model' && !o.description ? (
                <>
                  {/* ticket 1752: the name takes the room first; the badge and the price drop to a second line before it is cut, and only a name longer than the row ends in an ellipsis. */}
                  <span data-option-body className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
                    {titleOf(o, query, 'min-w-0 max-w-full', tipActive && o.id === activeId)}
                    {o.suffix ? <span data-option-suffix className="-ml-1 shrink-0 text-xs tabular-nums text-muted-foreground">{o.suffix}</span> : null}
                    {/* the badge and the price move as one piece, so a narrow row puts them together under the name. */}
                    {o.tag || o.meta ? (
                      <span className="flex min-w-0 shrink-0 grow items-center gap-2">
                        {o.tag ? <Badge className="shrink-0">{o.tag}</Badge> : null}
                        {o.meta ? <span data-option-meta className="ml-auto shrink-0 whitespace-nowrap text-right text-xs tabular-nums text-muted-foreground">{o.meta}</span> : null}
                      </span>
                    ) : null}
                  </span>
                  {o.trail}
                </>
              ) : (
                <>
                  {titleOf(o, query, !o.description && !o.suffix ? 'min-w-0 flex-1 truncate' : titleFirst ? 'min-w-0 truncate' : 'min-w-0 max-w-3/5 shrink-0 truncate', tipActive && o.id === activeId)}
                  {o.trail}
                  {o.tag ? <Badge className="shrink-0">{o.tag}</Badge> : null}
                  {o.description ? <span className={descClass}>{o.description}</span> : null}
                  {o.suffix ? <span className={descClass}>{o.suffix}</span> : null}
                </>
              )}
              {o.aside}
              {o.meta && !o.wrap && !(o.fit === 'model' && !o.second && !o.description) ? <span data-option-meta className="max-w-[40%] min-w-24 shrink-0 whitespace-nowrap text-right text-xs tabular-nums text-muted-foreground">{o.meta}</span> : null}
              {o.keys ? <Kbd keys={o.keys} /> : null}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** A row's label: plain (with its marks), or a model name (ticket 1370), inside the app tooltip when the row has one. */
function titleOf(o: ListboxOption, query: string | undefined, cls: string, keyTip: boolean): ReactNode {
  const body = o.fit === 'model'
    ? <ModelNameEnd text={o.label} query={query} className={cls.replace(' truncate', '')} />
    : <span data-option-title className={cls}>{o.marks && o.marks.length > 0 ? <Marked text={o.label} marks={o.marks} /> : o.label}</span>;
  const titled = o.fit === 'model' ? <span data-option-title className={cn('flex', cls.replace(' truncate', ''))}>{body}</span> : body;
  if (!o.tip) return titled;
  return <Tooltip label={o.tip} show={keyTip} className={cn('min-w-0', cls.includes('flex-1') && 'flex-1', cls.includes('max-w-full') && 'max-w-full')}>{titled}</Tooltip>;
}

/** ticket 700: `text` with the given [start, length] ranges in <mark> (ranges outside the text are ignored). */
export function Marked({ text, marks }: { text: string; marks: ReadonlyArray<readonly [number, number]> }) {
  const parts: ReactNode[] = [];
  let at = 0;
  [...marks].sort((a, b) => a[0] - b[0]).forEach(([start, len], i) => {
    if (start < at || start >= text.length) return;
    const end = Math.min(text.length, start + len);
    if (start > at) parts.push(text.slice(at, start));
    parts.push(<mark key={i} data-search-match className="rounded-sm bg-selection px-0 text-foreground">{text.slice(start, end)}</mark>);
    at = end;
  });
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}
