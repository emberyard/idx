import { Link2, Activity, Gauge, Archive, ArrowLeft, Clock, FileText, FlaskConical, HardDrive, Info, Keyboard, ListChecks, MessagesSquare, Palette, Plug, ShieldCheck, SlidersHorizontal, Smartphone, UserRound } from 'lucide-react';
import { SHARED_INSTRUCTIONS } from '@idx/protocol/config-shared-instructions';
import { ACTION_COPY, DATA_REMOVAL, INTEL_POINTERS, LABS, PHONE_REMOTE, SIMPLER, USAGE_PAGE, type SimplerSectionId, TIME_LEDGER, TRUST, WORKING_RULES } from '#config';
import { useLab, useSimpler } from '../store/labs';
import { cn } from '../lib/cn';
import { useActions, useIdx } from '../store/context';
import type { SettingsSection } from '../store/store';

export const SECTIONS: { id: SettingsSection; label: string; icon: typeof Info }[] = [
  { id: 'general', label: 'General', icon: SlidersHorizontal },
  { id: 'permissions', label: TRUST.section, icon: ShieldCheck },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'profiles', label: 'Accounts', icon: UserRound },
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

/** ticket 737 (Simpler layout): the nine sections. Each holds one or more of the old pages; a page with company shows them as tabs. */
const ICONS: Record<SimplerSectionId, typeof Info> = { general: SlidersHorizontal, chats: MessagesSquare, appearance: Palette, profiles: UserRound, phone: Smartphone, rules: ListChecks, permissions: ShieldCheck, data: HardDrive, labs: FlaskConical, about: Info };
export const SIMPLER_SECTIONS: { id: SettingsSection; label: string; icon: typeof Info; holds: readonly SettingsSection[] }[] = SIMPLER.sections.map((g) => ({ id: g.id, label: g.label, icon: ICONS[g.id], holds: g.holds }));
/** The nine-section group a page belongs to (Third-party notices and the time view sit under About). */
export function simplerGroupOf(section: SettingsSection): (typeof SIMPLER_SECTIONS)[number] {
  const page = section === 'notices' ? 'about' : section === 'time' ? 'diagnostics' : section;
  return SIMPLER_SECTIONS.find((g) => g.holds.includes(page)) ?? SIMPLER_SECTIONS[0]!;
}
/** The pages of a group as tabs (labels from the old section list). */
export const groupTabs = (g: (typeof SIMPLER_SECTIONS)[number]): { id: SettingsSection; label: string }[] =>
  g.holds.map((id) => ({ id, label: id === g.id ? g.label : SECTIONS.find((x) => x.id === id)?.label ?? id }));

export function SettingsNav() {
  // Sub-pages keep their parent selected (Third-party notices lives under About).
  const simpler = useSimpler();
  const usageOn = useLab(USAGE_PAGE.labId).state !== 'off';
  const current = useIdx((s) => (simpler ? simplerGroupOf(s.settingsSection).id : s.settingsSection === 'notices' ? 'about' : s.settingsSection));
  const actions = useActions();
  return (
    <nav aria-label="Settings" className="surface-grain flex h-full w-full flex-col gap-0.5 border-r border-sidebar-border bg-sidebar p-2 text-sidebar-foreground">
      {(simpler ? SIMPLER_SECTIONS : SECTIONS.filter((s) => s.id !== 'usage' || usageOn)).map((s) => (
        <button key={s.id} type="button" aria-current={s.id === current || undefined} onClick={() => actions.openSettings(s.id)}
          className={cn('flex h-control items-center gap-2 rounded-md px-2 text-sm transition-quick [&_svg]:size-icon [&_svg]:text-sidebar-muted-foreground',
            s.id === current ? 'bg-sidebar-row-active' : 'hover:bg-sidebar-row-hover')}>
          <s.icon aria-hidden />{s.label}
        </button>
      ))}
      <div className="flex-1" />
      <button type="button" onClick={() => actions.closeSettings()} className="flex h-control items-center gap-2 rounded-md px-2 text-sm hover:bg-sidebar-row-hover">
        <ArrowLeft aria-hidden className="size-icon" />{ACTION_COPY.backToChats}
      </button>
    </nav>
  );
}
