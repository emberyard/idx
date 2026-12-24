import { SIDEBAR_COLUMN, type SidebarSection } from '#config';
import { ArrowDown, ArrowUp, ChevronRight, EyeOff } from 'lucide-react';
import { type MouseEvent, type ReactNode, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { useCalmScreen } from '../store/calmScreen';
import { Disclosure } from '../ui/Disclosure';
import { DropdownMenu, FoldToggle, type MenuEntry, Reveal, RevealSlot, Truncate } from '../ui';
import { revealGroup } from '../ui/Reveal';
import { hideSection, moveSection, useSectionOrder } from './columnSections';
import { RowEnd } from './RowEnd';

/**
 * ticket 1563: the header of one section of the sidebar column (a shelf). Icon, name; the whole name is the fold button. ticket 1757: the icon is the lead (16 px at x 20) and turns into
 * the fold chevron on hover or focus; the count (and a dot on a folded shelf when a chat inside needs you) is in the right grid, and the two hover actions (`add` in R2, `menu` in R1)
 * sit over those columns and reserve nothing. Right-click (or the menu key) offers Move up / Move down / Hide.
 * A shelf has a 16 px gap and a rule above it (not the first), 8 px under the rule, 4 px between its heading and its first row.
 */
export function SectionFold({ id, label, icon, count, needs = 0, open, onOpenChange, fold, add, menu, children, testId }: {
  id: SidebarSection; label: string; icon: ReactNode; count?: number | undefined; needs?: number; open: boolean; onOpenChange: (open: boolean) => void;
  /** ticket 1769: hover actions left of R2 (ticket 1772: Open a project folder, New sandbox); they take no column of their own. */ fold?: ReactNode;
  /** The second hover action (R2): ticket 1772, Collapse all / Expand all. */ add?: ReactNode;
  /** The ⋯ menu (R1): given its open state so the actions stay shown while it is open. */ menu?: ((m: { open: boolean; setOpen: (v: boolean) => void }) => ReactNode) | undefined;
  children: ReactNode; testId?: string;
}) {
  const C = SIDEBAR_COLUMN.copy;
  const order = useSectionOrder();
  const head = useRef<HTMLDivElement>(null);
  const [ctx, setCtx] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const at = order.indexOf(id);
  const entries = (): MenuEntry[] => [
    { kind: 'item', id: 'up', label: C.moveUp, icon: ArrowUp, disabled: at <= 0, onSelect: () => moveSection(id, -1) },
    { kind: 'item', id: 'down', label: C.moveDown, icon: ArrowDown, disabled: at < 0 || at >= order.length - 1, onSelect: () => moveSection(id, 1) },
    { kind: 'separator', id: 'sep' },
    { kind: 'item', id: 'hide', label: C.hide, icon: EyeOff, onSelect: () => hideSection(id) },
  ];
  const panelId = `sidebar-section-${id}`;
  // ticket 1903: every group of the column (what needs you, what finished, projects, chats) has one heading, the caption in the third ink.
  const name = useCalmScreen() ? 'sidebar-head text-sidebar-header-foreground group-hover/head:text-sidebar-foreground' : 'group-label text-sidebar-foreground';
  const hasActions = Boolean(add) || Boolean(menu) || Boolean(fold);
  const empty = count === 0 && !hasActions;
  const countText = count ? <span data-section-count>{count}</span> : null;
  const needsDot = !open && needs > 0 ? <span role="img" data-section-needs={needs} aria-label={C.foldedNeeds(needs)} className="size-1.5 shrink-0 rounded-full bg-attn-text" /> : null;
  return (
    <section aria-label={label} data-sidebar-section={id === 'chats' ? 'quick-chats' : 'other-projects'} data-section-id={id} data-open={open || undefined} data-reveal-group="" className="group/other flex flex-col">
      <div ref={head} data-section-head={testId ?? id} data-fold-head data-testid={testId} {...revealGroup(menuOpen)} onContextMenu={(e: MouseEvent) => { e.preventDefault(); setCtx(true); }}
        // ticket 1757: a rule above every shelf but the first, 16 px of air above it and 8 below.
        className="sticky top-0 layer-sticky mt-sidebar-gap-shelf flex shrink-0 flex-col border-t border-sidebar-border bg-sidebar pt-sidebar-gap-shelf-in [section:first-child>&]:mt-sidebar-gap-shelf-in [section:first-child>&]:border-t-0 [section:first-child>&]:pt-0">
        <div className="group/head relative flex h-control-sm items-center pr-2 pl-2">
          {empty ? (
            // ticket 1617: a section with nothing in it is quiet words, no chevron (there is nothing to fold).
            <span data-section-empty={id} className="flex h-full min-w-0 flex-1 items-center gap-2">
              <span aria-hidden data-shelf-icon className="inline-flex size-icon shrink-0 items-center justify-center text-sidebar-muted-foreground [&_svg]:size-icon">{icon}</span>
              <Truncate text={label} data-shelf-label="" className={cn(name, 'min-w-0 whitespace-nowrap')} />
              <RowEnd r1={countText} />
            </span>
          ) : (
            <FoldToggle open={open} onToggle={() => onOpenChange(!open)} controls={panelId} data-section-toggle={id} chevron={false}
              className="h-full min-w-0 flex-1 justify-start gap-2 px-0 font-normal">
              <RevealSlot className="size-icon shrink-0 justify-items-center text-sidebar-muted-foreground" rest={<span aria-hidden data-shelf-icon className="inline-flex size-icon items-center justify-center [&_svg]:size-icon">{icon}</span>}>
                <ChevronRight aria-hidden data-fold-chevron data-chevron-size="md" className={cn('size-icon shrink-0 transition-quick', open && 'rotate-90')} />
              </RevealSlot>
              <Truncate text={label} data-shelf-label="" className={cn(name, 'min-w-0 whitespace-nowrap')} />
              <span className="flex-1" />
              <RowEnd r2={needsDot} r1={countText} r2Replaced={Boolean(add)} r1Replaced={Boolean(menu)} />
            </FoldToggle>
          )}
          {hasActions ? (
            <span data-row-end-actions className="absolute top-0 right-2 flex h-control-sm items-center gap-(--spacing-sidebar-r-gap)">
              {fold ? <Reveal as="span" shown={menuOpen} data-fold-action className="flex shrink-0 items-center justify-center">{fold}</Reveal> : null}
              <Reveal as="span" shown={menuOpen} data-r2-action className="flex size-(--spacing-sidebar-r2) shrink-0 items-center justify-center [&_button]:-mx-1">{add}</Reveal>
              <Reveal as="span" shown={menuOpen} data-slot="more" className="flex w-(--spacing-sidebar-r1) shrink-0 items-center justify-end [&_button]:-mr-1">{menu ? menu({ open: menuOpen, setOpen: setMenuOpen }) : null}</Reveal>
            </span>
          ) : null}
          <DropdownMenu label={C.sectionMenu} align="start" open={ctx} onOpenChange={setCtx} anchorRef={head} entries={ctx ? entries() : []} />
        </div>
      </div>
      <Disclosure open={open}><div id={panelId} className="flex flex-col gap-0 pt-sidebar-gap-head">{children}</div></Disclosure>
    </section>
  );
}
