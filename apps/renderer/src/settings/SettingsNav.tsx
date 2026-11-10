import { ArrowLeft, ChevronRight } from 'lucide-react';
import { ACTION_COPY, keysFor, SETTINGS_NAV } from '#config';
import { useState } from 'react';
import { cn } from '../lib/cn';
import { foldMemory, useFoldMemory } from '../store/foldMemory';
import { useActions, useIdx } from '../store/context';
import { Kbd } from '../ui';
import { sessionLabel } from '../store/selectors';
import { navIcon } from './navIcons';
import { PAGE_LIST } from './settingsIndex';
import { SettingsSearch } from './SettingsSearch';

const FOLD_SCOPE = 'settings';
const FOLD_ID = 'advanced';
const ADVANCED_IDS: readonly string[] = SETTINGS_NAV.advanced.map((a) => a.id);

/** The words of the way back: the Inbox, Projects, Activity, or the chat's own title. */
export function useBackLabel(): string {
  const ret = useIdx((s) => s.settingsReturn);
  const title = useIdx((s) => {
    const p = s.activeProjectId;
    const id = p ? s.activeSessionByProject[p] : null;
    const session = id ? s.sessions[id] : undefined;
    return session ? sessionLabel(session) : null;
  });
  const place = ret && ret !== 'chat' ? SETTINGS_NAV.copy.places[ret] ?? null : null;
  return place || title ? SETTINGS_NAV.copy.backTo(place ?? title!) : ACTION_COPY.backToChats;
}

/**
 * ticket 1165: the Settings list takes the sidebar slot at its width, so the left edge never jumps. A search box, the 10 entries, a hairline, one closed
 * Advanced group (Labs, Diagnostics, About; it opens itself when one of them is shown, and remembers its state) and the way back, which Esc also takes.
 */
export function SettingsNav() {
  const current = useIdx((s) => s.settingsSection);
  const actions = useActions();
  const stored = useFoldMemory(FOLD_SCOPE, FOLD_ID);
  const inAdvanced = ADVANCED_IDS.includes(current);
  const open = inAdvanced || stored === true;
  // ticket 935: while the search box has text, its results take the place of the entries.
  const [query, setQuery] = useState('');
  const searching = query.trim().length > 0;
  const back = useBackLabel();
  const row = (id: string, label: string, icon: string, indent: boolean) => {
    const Icon = navIcon(icon);
    const on = id === current;
    return (
      <button key={id} type="button" aria-current={on || undefined} data-testid={`settings-nav-${id}`} onClick={() => actions.openSettings(id as never)}
        className={cn('flex h-control items-center gap-2 rounded-md px-2 type-ui transition-quick focus-ring-inset [&_svg]:size-icon', indent && 'ml-3',
          on ? 'bg-sidebar-row-active font-medium text-sidebar-foreground [&_svg]:text-sidebar-foreground' : 'text-sidebar-muted-foreground state-fill hover:text-sidebar-foreground [&_svg]:text-sidebar-muted-foreground')}>
        <Icon aria-hidden />{label}
      </button>
    );
  };
  return (
    <nav aria-label="Settings" data-testid="settings-nav" className="surface-grain flex h-full w-full flex-col gap-0.5 border-r border-sidebar-border bg-sidebar p-2 text-sidebar-foreground">
      <div className={cn('flex flex-col pb-1.5', searching && 'min-h-0 flex-1')}><SettingsSearch query={query} onQuery={setQuery} /></div>
      {searching ? null : (
        <>
          {PAGE_LIST.filter((p) => !p.advanced).map((p) => row(p.id, p.label, p.icon, false))}
          <div role="separator" className="mx-2 my-1.5 border-t border-sidebar-border" />
          <button type="button" aria-expanded={open} data-testid="settings-nav-advanced" onClick={() => foldMemory.set(FOLD_SCOPE, FOLD_ID, !open)}
            className="flex h-7 items-center gap-1.5 rounded-md px-2 type-meta font-medium text-sidebar-muted-foreground transition-quick state-fill hover:text-sidebar-foreground focus-ring-inset">
            <ChevronRight aria-hidden className={cn('size-icon-sm transition-quick', open && 'rotate-90')} />{SETTINGS_NAV.copy.advanced}
          </button>
          {open ? PAGE_LIST.filter((p) => p.advanced).map((p) => row(p.id, p.label, p.icon, true)) : null}
          <div className="flex-1" />
        </>
      )}
      <button type="button" data-testid="settings-back" aria-label={back} onClick={() => actions.closeSettings()}
        className="flex h-control items-center gap-2 rounded-md px-2 type-ui text-sidebar-muted-foreground transition-quick state-fill hover:text-sidebar-foreground focus-ring-inset">
        <ArrowLeft aria-hidden className="size-icon" /><span className="min-w-0 flex-1 truncate text-left">{back}</span><Kbd keys="esc" />
      </button>
    </nav>
  );
}

/** The key of the way back, for a tooltip or a test. */
export const BACK_KEYS = keysFor('close.focused');
