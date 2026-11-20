import { ACTION_COPY, keysFor, SETTINGS_NAV } from '#config';
import { cn } from '../lib/cn';
import { foldMemory, useFoldMemory } from '../store/foldMemory';
import { useActions, useIdx } from '../store/context';
import { FoldToggle, Row } from '../ui';
import { navIcon } from './navIcons';
import { sessionLabel } from '../store/selectors';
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
 * ticket 1259: the page list of the Settings dialog (213 px). A search box, the 10 pages with their icons, a hairline, and one closed Advanced group
 * (Labs, Diagnostics, About; it opens itself when one of them is shown, and remembers its state). The way back is the dialog header's close button.
 */
export function SettingsNav() {
  const current = useIdx((s) => s.settingsSection);
  const actions = useActions();
  const stored = useFoldMemory(FOLD_SCOPE, FOLD_ID);
  const inAdvanced = ADVANCED_IDS.includes(current);
  const open = inAdvanced || stored === true;
  const row = (id: string, label: string, indent: boolean) => {
    const on = id === current;
    const Icon = navIcon(PAGE_LIST.find((p) => p.id === id)?.icon ?? '');
    return (
      <Row key={id} variant="nav" size="md" title={label} selected={on} onClick={() => actions.openSettings(id as never)} leading={<Icon aria-hidden />}
        controlProps={{ 'data-testid': `settings-nav-${id}` }} className={cn(indent && 'ml-3')} />
    );
  };
  return (
    <nav aria-label="Settings" data-testid="settings-nav" className="flex h-full w-full flex-col gap-0.5 bg-transparent p-2 text-foreground">
      <div className="flex flex-col pb-1.5"><SettingsSearch /></div>
      <>
          {PAGE_LIST.filter((p) => !p.advanced).map((p) => row(p.id, p.label, false))}
          <div role="separator" className="mx-2 my-1.5 border-t border-border" />
          <FoldToggle open={open} data-testid="settings-nav-advanced" onToggle={() => foldMemory.set(FOLD_SCOPE, FOLD_ID, !open)} className="px-2 text-muted-foreground hover:text-foreground">
            {SETTINGS_NAV.copy.advanced}
          </FoldToggle>
          {open ? PAGE_LIST.filter((p) => p.advanced).map((p) => row(p.id, p.label, true)) : null}
          <div className="flex-1" />
      </>
    </nav>
  );
}

/** The key of the way back, for a tooltip or a test. */
export const BACK_KEYS = keysFor('close.focused');
