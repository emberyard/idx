import { SIMPLER } from '#config';
import { ChevronRight } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { cn } from '../lib/cn';
import { Card as KitCard } from '../ui/Card';
import { StackContext } from './row/context';
import { SettingRow } from './row/rows';
import { useFoldWanted } from './reveal';

export { StackContext };

/**
 * ticket 1165: the old row, now a thin wrapper over the framework's row frame (label left, control right-aligned in the 760 column, one grid), so a page that
 * has not been converted yet (lanes L1 / L2) sits in the new frame with the new anatomy. It has no home key: it is found by its label, and its own
 * words keep their length and markup until the page is converted to `S/row/*`.
 */
export function Row({ label, description, compact = false, wide = false, children }: { label: string; description?: ReactNode | undefined; compact?: boolean; /** A wide choice (five segments) sits under the label, even on a roomy page. */ wide?: boolean; children: ReactNode }) {
  void compact;
  return <SettingRow label={label} legacyHelp={description} stack={wide}>{children}</SettingRow>;
}
/** A titled block of a settings page (the Diagnostics sections). */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section data-settings-section={title} className="flex flex-col gap-2"><h2 className="group-label text-muted-foreground">{title}</h2>{children}</section>;
}
/** ticket 1164: a thin wrapper over the kit's card (the same fill, hairline and radius as before; the rows inside pad themselves). */
export const Card = ({ children }: { children: ReactNode }) => <KitCard padded={false}>{children}</KitCard>;

/**
 * ticket 737 (Simpler layout): the rows whose default suits most days, folded at the end of a card. Closed by default; a search result inside the fold opens it.
 * ticket 1165: pages now have one `AdvancedFold` of their own; this stays for a card's own fold until the page is converted.
 */
export function Advanced({ id, label, hint, children }: { id: string; label?: string | undefined; hint?: string | undefined; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const wanted = useFoldWanted(id);
  useEffect(() => { if (wanted) setOpen(true); }, [wanted]);
  return (
    <div data-advanced={id} className="border-t border-border first:border-t-0">
      <button type="button" aria-expanded={open} data-advanced-toggle={id} onClick={() => setOpen(!open)}
        className="flex min-h-7 w-full items-start gap-2 px-4 py-2 text-left type-ui font-medium text-muted-foreground transition-quick hover:text-foreground focus-ring-inset">
        <ChevronRight aria-hidden className={cn('mt-0.5 size-icon-sm transition-quick', open && 'rotate-90')} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span>{label ?? SIMPLER.copy.advanced}</span>
          <span className="type-meta font-normal">{hint ?? SIMPLER.copy.advancedHint}</span>
        </span>
      </button>
      {open ? <div data-advanced-rows={id} className="border-t border-border">{children}</div> : null}
    </div>
  );
}
