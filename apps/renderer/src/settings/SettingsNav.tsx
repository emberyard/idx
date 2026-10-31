import { Activity, Archive, ArrowLeft, Clock, FileText, FlaskConical, HardDrive, Info, Keyboard, ListChecks, Palette, Plug, ShieldCheck, SlidersHorizontal, Smartphone, UserRound } from 'lucide-react';
import { ACTION_COPY, DATA_REMOVAL, INTEL_POINTERS, LABS, PHONE_REMOTE, TIME_LEDGER, TRUST, WORKING_RULES } from '#config';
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
  { id: 'context', label: INTEL_POINTERS.section, icon: FileText },
  { id: 'shortcuts', label: 'Shortcuts', icon: Keyboard },
  { id: 'archive', label: 'Archive', icon: Archive },
  { id: 'data', label: DATA_REMOVAL.copy.section, icon: HardDrive },
  { id: 'labs', label: LABS.section, icon: FlaskConical },
  { id: 'time', label: TIME_LEDGER.copy.nav, icon: Clock },
  { id: 'diagnostics', label: 'Diagnostics', icon: Activity },
  { id: 'about', label: 'About', icon: Info },
];

export function SettingsNav() {
  // Sub-pages keep their parent selected (Third-party notices lives under About).
  const current = useIdx((s) => (s.settingsSection === 'notices' ? 'about' : s.settingsSection));
  const actions = useActions();
  return (
    <nav aria-label="Settings" className="surface-grain flex h-full w-full flex-col gap-0.5 border-r border-sidebar-border bg-sidebar p-2 text-sidebar-foreground">
      {SECTIONS.map((s) => (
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
