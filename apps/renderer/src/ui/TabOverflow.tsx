import { ChevronDown } from 'lucide-react';
import { cn } from '../lib/cn';
import { DropdownMenu } from './DropdownMenu';

/**
 * ticket 76: a tab strip with many tabs shows the first `max` (always including the active one, which takes the last
 * visible slot when it would otherwise overflow) and moves the rest into a "N more" menu. Strip width never depends on
 * the tab count beyond `max`, so the strip does not grow a scrollbar or push its buttons away.
 */
export function splitTabs<T extends { id: string }>(tabs: readonly T[], activeId: string | null | undefined, max: number): { visible: T[]; overflow: T[] } {
  if (tabs.length <= max) return { visible: [...tabs], overflow: [] };
  const activeAt = tabs.findIndex((t) => t.id === activeId);
  const head = tabs.slice(0, max);
  if (activeAt >= max) head[max - 1] = tabs[activeAt]!;
  const shown = new Set(head.map((t) => t.id));
  return { visible: head, overflow: tabs.filter((t) => !shown.has(t.id)) };
}

/** The "N more" trigger and its menu of overflowed tabs. Renders nothing when nothing overflows. */
export function TabOverflowMenu({ tabs, label, onSelect, className }: { tabs: ReadonlyArray<{ id: string; label: string }>; label: string; onSelect(id: string): void; className?: string }) {
  if (tabs.length === 0) return null;
  return (
    <DropdownMenu label={label}
      entries={tabs.map((t) => ({ kind: 'item' as const, id: t.id, label: t.label, onSelect: () => onSelect(t.id) }))}
      trigger={(p) => (
        <button type="button" {...p} aria-label={`${label}: ${tabs.length} more`}
          className={cn('flex h-control-xs shrink-0 items-center gap-0.5 rounded-md px-1.5 text-xs text-muted-foreground transition-quick hover:bg-hover hover:text-foreground', className)}>
          {`${tabs.length} more`}<ChevronDown aria-hidden className="size-icon-sm" />
        </button>
      )} />
  );
}
