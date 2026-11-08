import { Link2, Activity, Gauge, Archive, ArrowLeft, Clock, FileText, FlaskConical, HardDrive, Info, Keyboard, ListChecks, Palette, Plug, ShieldCheck, SlidersHorizontal, Smartphone, UserRound } from 'lucide-react';
import { SHARED_INSTRUCTIONS } from '@idx/protocol/config-shared-instructions';
import { ACTION_COPY, DATA_REMOVAL, INTEL_POINTERS, LABS, PHONE_REMOTE, SIMPLER, USAGE_PAGE, type SimplerSectionId, TIME_LEDGER, TRUST, WORKING_RULES } from '#config';
import { useState } from 'react';
import { cn } from '../lib/cn';
import { SettingsSearch } from './SettingsSearch';
import { useActions, useIdx } from '../store/context';
import type { SettingsSection } from '../store/store';

export const SECTIONS: { id: SettingsSection; label: string; icon: typeof Info }[] = [
  { id: 'general', label: 'General', icon: SlidersHorizontal },
  { id: 'permissions', label: TRUST.section, icon: ShieldCheck },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'profiles', label: 'Accounts & CLIs', icon: UserRound },
  { id: 'connections', label: 'Connections', icon: Plug },
  { id: 'phone', label: PHONE_REMOTE.copy.section, icon: Smartphone },
  { id: 'rules', label: WORKING_RULES.section, icon: ListChecks },
  { id: 'instructions', label: SHARED_INSTRUCTIONS.section, icon: Link2 },
  { id: 'context', label: INTEL_POINTERS.section, icon: FileText },
  { id: 'shortcuts', label: 'Shortcuts', icon: Keyboard },
  { id: 'archive', label: 'Archive', icon: Archive },
  { id: 'data', label: DATA_REMOVAL.copy.section, icon: HardDrive },
  { id: 'labs', label: LABS.section, icon: FlaskConical },
  { id: 'usage', label: USAGE_PAGE.copy.section, icon: Gauge },
  { id: 'time', label: TIME_LEDGER.copy.nav, icon: Clock },
  { id: 'diagnostics', label: 'Diagnostics', icon: Activity },
  { id: 'about', label: 'About', icon: Info },
];

/** Eight sections. A section that holds more than one page shows the others as tabs. */
const ICONS: Record<SimplerSectionId, typeof Info> = { general: SlidersHorizontal, appearance: Palette, profiles: UserRound, phone: Smartphone, rules: ListChecks, permissions: ShieldCheck, data: HardDrive, about: Info };
export const SIMPLER_SECTIONS: { id: SettingsSection; label: string; icon: typeof Info; holds: readonly SettingsSection[] }[] = SIMPLER.sections.map((g) => ({ id: g.id, label: g.label, icon: ICONS[g.id], holds: g.holds }));
/** Held pages that are not their own sidebar row. */
const HELD_LABEL: Partial<Record<SettingsSection, string>> = { chats: 'Chats' };
/** The label a page uses in a tab and in search. */
export function sectionLabel(id: SettingsSection): string {
  return SECTIONS.find((x) => x.id === id)?.label ?? HELD_LABEL[id] ?? id;
}
/** The group a page belongs to (Third-party notices and the time view sit under About). */
export function simplerGroupOf(section: SettingsSection): (typeof SIMPLER_SECTIONS)[number] {
  const page = section === 'notices' ? 'about' : section === 'time' ? 'diagnostics' : section === 'archive' ? 'data' : section;
  return SIMPLER_SECTIONS.find((g) => g.holds.includes(page)) ?? SIMPLER_SECTIONS[0]!;
}
/** The pages of a group as tabs. A tab that repeats the sidebar label is dropped. */
export const groupTabs = (g: (typeof SIMPLER_SECTIONS)[number]): { id: SettingsSection; label: string }[] =>
  g.holds.map((id) => ({ id, label: sectionLabel(id) })).filter((t) => t.label !== g.label);

export function SettingsNav() {
  // Sub-pages keep their parent selected (Third-party notices lives under About).
  const current = useIdx((s) => simplerGroupOf(s.settingsSection).id);
  const actions = useActions();
  // ticket 935: while the search box has text, its results take the place of the sections.
  const [query, setQuery] = useState('');
  const searching = query.trim().length > 0;
  return (
    <nav aria-label="Settings" className="surface-grain flex h-full w-full flex-col gap-0.5 border-r border-sidebar-border bg-sidebar p-2 text-sidebar-foreground">
      <div className={cn('flex flex-col pb-1.5', searching && 'min-h-0 flex-1')}><SettingsSearch query={query} onQuery={setQuery} /></div>
      {searching ? null : SIMPLER_SECTIONS.map((s) => (
        <button key={s.id} type="button" aria-current={s.id === current || undefined} onClick={() => actions.openSettings(s.id)}
          className={cn('flex h-control items-center gap-2 rounded-md px-2 text-sm transition-quick focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-icon',
            s.id === current ? 'bg-sidebar-row-active font-medium text-sidebar-foreground [&_svg]:text-sidebar-foreground' : 'text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground [&_svg]:text-sidebar-muted-foreground')}>
          <s.icon aria-hidden />{s.label}
        </button>
      ))}
      {searching ? null : <div className="flex-1" />}
      <button type="button" onClick={() => actions.closeSettings()} className="flex h-control items-center gap-2 rounded-md px-2 text-sm text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ArrowLeft aria-hidden className="size-icon" />{ACTION_COPY.backToChats}
      </button>
    </nav>
  );
}
