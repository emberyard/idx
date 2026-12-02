import { SIDEBAR_COLUMN, type SidebarSection } from '#config';
import { ArrowDown, ArrowUp, EyeOff } from 'lucide-react';
import { type MouseEvent, type ReactNode, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { Disclosure } from '../ui/Disclosure';
import { DropdownMenu, FoldToggle, type MenuEntry } from '../ui';
import { hideSection, moveSection, useSectionOrder } from './columnSections';
import { SectionLabel } from './marks';

/**
 * ticket 1563: the header of one section of the sidebar column. Chevron, name, count, then its actions at the right; the whole name is the fold button. A dot
 * on a folded header means a chat inside needs you (plain count in the hover text). Right-click (or the menu key) offers Move up / Move down / Hide.
 * A section header is the only fold level above a project.
 */
export function SectionFold({ id, label, count, needs = 0, open, onOpenChange, actions, children, testId }: {
  id: SidebarSection; label: string; count?: number | undefined; needs?: number; open: boolean; onOpenChange: (open: boolean) => void; actions?: ReactNode; children: ReactNode; testId?: string;
}) {
  const C = SIDEBAR_COLUMN.copy;
  const order = useSectionOrder();
  const head = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState(false);
  const at = order.indexOf(id);
  const entries = (): MenuEntry[] => [
    { kind: 'item', id: 'up', label: C.moveUp, icon: ArrowUp, disabled: at <= 0, onSelect: () => moveSection(id, -1) },
    { kind: 'item', id: 'down', label: C.moveDown, icon: ArrowDown, disabled: at < 0 || at >= order.length - 1, onSelect: () => moveSection(id, 1) },
    { kind: 'separator', id: 'sep' },
    { kind: 'item', id: 'hide', label: C.hide, icon: EyeOff, onSelect: () => hideSection(id) },
  ];
  const panelId = `sidebar-section-${id}`;
  const empty = count === 0 && !actions;
  return (
    <section aria-label={label} data-sidebar-section={id === 'chats' ? 'quick-chats' : 'other-projects'} data-section-id={id} data-open={open || undefined} data-reveal-group="" className="group/other flex flex-col">
      <div ref={head} data-section-head={testId ?? id} data-fold-head data-testid={testId} onContextMenu={(e: MouseEvent) => { e.preventDefault(); setMenu(true); }}
        className="sticky top-0 layer-sticky mt-3 flex h-control-sm shrink-0 items-center gap-1 bg-sidebar pr-0 pl-1.5">
        {empty ? (
          // ticket 1617: a section with nothing in it is quiet words, no chevron (there is nothing to fold).
          <span data-section-empty={id} className="inline-flex h-full min-w-0 items-center gap-1.5 type-meta font-normal text-sidebar-header-foreground"><SectionLabel label={label} count={count} /></span>
        ) : (
        <FoldToggle open={open} onToggle={() => onOpenChange(!open)} controls={panelId} data-section-toggle={id}
          className="h-full min-w-0 gap-1.5 px-0 font-normal text-sidebar-header-foreground hover:text-sidebar-foreground">
          <SectionLabel label={label} count={count} />
          {!open && needs > 0 ? <span role="img" data-section-needs={needs} aria-label={C.foldedNeeds(needs)} className="size-1.5 shrink-0 rounded-full bg-attn-text" /> : null}
        </FoldToggle>
        )}
        {actions ? <span className={cn('ml-auto flex shrink-0 items-center gap-0.5')}>{actions}</span> : null}
        <DropdownMenu label={C.sectionMenu} align="start" open={menu} onOpenChange={setMenu} anchorRef={head} entries={menu ? entries() : []} />
      </div>
      <Disclosure open={open}><div id={panelId} className="flex flex-col gap-0">{children}</div></Disclosure>
    </section>
  );
}
