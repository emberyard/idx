import { Check, ShieldAlert, X, type LucideIcon } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useRef } from 'react';
import { cn } from '../lib/cn';
import { uiPlatform } from '../lib/format';
import { nextTabIndex } from './tablist';
import { Tooltip } from './Tooltip';

export interface TabItem<V extends string> { value: V; label: string; icon?: LucideIcon; /** ticket 257: a small count after the label (Details: open items). */ badge?: number;
  /** ticket 586 / ticket 638: an option that is risky to pick (Bypass): chosen = red tint + a check mark, so colour is not the only cue; not chosen = a plain
   * option (its icon, e.g. a shield, marks it), so the red never makes it look picked. */
  danger?: boolean;
  /** ticket 1164 (K3): a `data-testid` on the tab button (a page's tests and live checks address its tabs by it). */
  testId?: string;
  /** Hover text on the tab (a preview hint), shown with the kit Tooltip. Stays off the close button. */
  title?: string;
  /** ticket 1353: the shortcut that opens this tab, shown in its tooltip (with `title`, or the label). */
  keys?: string;
  /** A mark after the label (Details: Preview). */
  adornment?: ReactNode;
  onDoubleClick?: () => void;
  className?: string;
  attrs?: Record<`data-${string}`, string | undefined>;
}
export interface TabsProps<V extends string> {
  label: string;
  items: readonly TabItem<V>[];
  value: V;
  onValueChange: (v: V) => void;
  variant?: 'segmented' | 'underline';
  /** A check mark on the picked tab, so the choice is not colour alone. Off by default: only a few option rows (Trust level) ask for it. */
  checkPicked?: boolean;
  idBase?: string;
  className?: string;
  /**
   * Show only each tab's icon; its label becomes the accessible name and the hover title (a narrow header).
   * `'inactive'` (ticket 218): the selected tab keeps its label, the others show their icon only (a header that is
   * nearly wide enough), so the step from labels to icons is gradual instead of one jump.
   */
  iconOnly?: boolean | 'inactive';
  /** Each tab gets its own close button. Delete, Backspace, or the platform close key (⌘W / Ctrl+W) on the focused tab closes it; focus moves to the neighbour. */
  onClose?: (value: V) => void;
  /** Accessible name of a tab's close button. Default `Close <label>`. */
  closeLabel?: (item: TabItem<V>) => string;
}

/** Delete, Backspace, or the platform's close-tab key, with no other modifiers. */
function isTabCloseKey(e: KeyboardEvent): boolean {
  if (e.altKey || e.shiftKey) return false;
  if ((e.key === 'Delete' || e.key === 'Backspace') && !e.metaKey && !e.ctrlKey) return true;
  if (e.key.toLowerCase() !== 'w') return false;
  const mac = uiPlatform() === 'darwin';
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

/** ticket 1164: `segmented` tabs are 24 high, `underline` tabs 28 (the control tokens); an icon-only strip is the `iconOnly` prop of either. */
export const TABS_VARIANTS = ['segmented', 'underline'] as const;
export const TABS_SIZE_TOKENS = { xs: 'control-xs', sm: 'control-sm' } as const;
/** ticket 1164 (K6, K7): contract props (`KIT.Tabs.props`). `testId` is a tab item field; `onClose` makes every tab closable. */
export const TABS_PROPS = ['testId', 'onClose'] as const satisfies readonly (keyof TabItem<string> | keyof TabsProps<string>)[];
export function Tabs<V extends string>({ label, items, value, onValueChange, variant = 'segmented', checkPicked = false, idBase, className, iconOnly = false, onClose, closeLabel }: TabsProps<V>) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const closeTab = (v: V) => {
    if (!onClose) return;
    const i = items.findIndex((t) => t.value === v);
    const neighbour = items[i + 1] ?? items[i - 1];
    onClose(v);
    if (neighbour) queueMicrotask(() => refs.current[neighbour.value]?.focus());
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (onClose && isTabCloseKey(e)) {
      const focused = items.find((t) => refs.current[t.value] === document.activeElement);
      const target = focused?.value ?? (items.some((t) => t.value === value) ? value : undefined);
      if (target === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      closeTab(target);
      return;
    }
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    const i = items.findIndex((t) => t.value === value);
    const n = nextTabIndex(items.length, i < 0 ? 0 : i, e.key);
    if (n === null) return;
    e.preventDefault();
    const next = items[n];
    if (!next) return;
    onValueChange(next.value);
    refs.current[next.value]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKeyDown} data-kit="tabs" data-variant={variant} data-size={variant === 'segmented' ? 'xs' : 'sm'}
      className={cn(variant === 'segmented' ? 'inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-md bg-input/40 p-0.5' : 'flex min-w-0 items-stretch gap-1 self-stretch overflow-x-auto', className)}>
      {items.map((t) => {
        const selected = t.value === value;
        const Icon = t.icon;
        const iconsOnly = !!Icon && (iconOnly === true || (iconOnly === 'inactive' && !selected));
        const button = (
            <button
              data-testid={t.testId}
              ref={(el) => { refs.current[t.value] = el; }}
              type="button"
              role="tab"
              id={idBase ? `${idBase}-tab-${t.value}` : undefined}
              aria-controls={idBase ? `${idBase}-panel-${t.value}` : undefined}
              aria-selected={selected}
              aria-label={iconsOnly ? (t.badge ? `${t.label}, ${t.badge} open` : t.label) : undefined}
              tabIndex={selected ? 0 : -1}
              onClick={() => onValueChange(t.value)}
              onDoubleClick={t.onDoubleClick}
              {...t.attrs}
              className={cn(
                // ticket 1181 (1b-15): one state set for both variants (hover, pressed, selected are fills; focus is drawn INSIDE, because the row scrolls and clips an outside ring).
                'inline-flex min-w-0 items-center gap-1.5 font-medium transition-quick focus-ring-inset [&_svg]:size-icon-sm',
                variant === 'segmented' ? 'min-h-control-xs rounded-sm border border-transparent px-2 text-xs' : 'relative min-h-control-sm rounded-none px-2 text-sm',
                // `danger` is a destructive tab (archive, delete). A mode name, including Bypass, does not use it. Amber is Needs you, never a mode.
                t.danger && selected ? 'bg-danger-surface text-danger-text'
                  // ticket 1247 r2 (DESIGN-V3): an underline tab is ink only. In front: primary ink over a square-ended 2 px accent bar on the row's bottom
                  // edge, no box. Others: secondary ink, primary on hover. The label never changes weight, so nothing moves.
                  : variant === 'underline' && !t.danger ? (selected ? 'text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:bg-focus' : 'text-muted-foreground hover:text-foreground')
                  : selected ? cn('bg-overlay-selected text-foreground-strong', variant === 'segmented' && 'border-muted-foreground')
                    : t.danger ? 'text-danger-text hover:bg-danger-surface active:bg-danger-surface'
                    : 'text-muted-foreground hover:bg-overlay-hover hover:text-foreground active:bg-overlay-pressed',
              )}
            >
              {Icon ? <Icon aria-hidden /> : t.danger && !selected ? <ShieldAlert aria-hidden data-tab-danger /> : null}
              {iconsOnly ? null : <span className="min-w-0 truncate">{t.label}</span>}
              {selected && (t.danger || checkPicked) ? <Check aria-hidden data-tab-check /> : null}
              {t.badge ? <span data-tab-badge className="rounded-sm bg-hover px-1 text-xs tabular-nums text-foreground">{t.badge}</span> : null}
              {t.adornment ? <span className="inline-flex shrink-0 items-center">{t.adornment}</span> : null}
            </button>
        );
        return (
          <div key={t.value} className={cn('flex min-w-0 shrink-0', variant === 'underline' ? 'items-stretch' : 'items-center', t.className)}>
            {(t.title || t.keys) && !iconsOnly ? <Tooltip label={t.title ?? t.label} {...(t.keys ? { keys: t.keys } : {})} className="min-w-0">{button}</Tooltip> : iconsOnly ? <Tooltip label={t.title ?? t.label} {...(t.keys ? { keys: t.keys } : {})}>{button}</Tooltip> : button}
            {onClose ? (
              <button type="button" tabIndex={-1} aria-label={closeLabel?.(t) ?? `Close ${t.label}`} onClick={() => closeTab(t.value)}
                className="grid size-control-xs shrink-0 place-items-center self-center rounded-md text-muted-foreground transition-quick focus-ring-inset hover:bg-overlay-hover hover:text-foreground">
                <X aria-hidden className="size-icon-sm" />
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
