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
