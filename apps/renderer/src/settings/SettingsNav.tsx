import { ACTION_COPY, keysFor, SETTINGS_NAV } from '#config';
import { devFlavor } from '../lib/devMarker';
import { useActions, useIdx } from '../store/context';
import { Row } from '../ui';
import { navIcon } from './navIcons';
import { sessionLabel } from '../store/selectors';
import { defaultLook, lookFits, useSettingsLook, visibleLooks } from './look';
import { SettingsSearch } from './SettingsSearch';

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

/** The section list: search, then one row per area. Toolbox only on the dev flavour. */
export function SettingsNav() {
  const section = useIdx((s) => s.settingsSection);
  const actions = useActions();
  const active = useSettingsLook((s) => s.active);
  const lens = useSettingsLook((s) => s.lens);
  const current = active && lookFits(lens, section) && lens ? lens : defaultLook(section);
  const open = (id: typeof current) => {
    const spec = visibleLooks(devFlavor()).find((item) => item.id === id);
    if (!spec) return;
    useSettingsLook.getState().set(spec.id);
    actions.openSettings(spec.section);
  };
  return (
    <nav aria-label="Settings" data-testid="settings-nav" className="flex h-full w-full flex-col gap-0.5 bg-transparent p-2 text-foreground">
      <div className="flex flex-col pb-1.5"><SettingsSearch /></div>
      {visibleLooks(devFlavor()).map((item) => {
        const Icon = navIcon(item.icon);
        const on = item.id === current;
        return (
          <Row key={item.id} variant="nav" size="md" title={item.label} selected={on} onClick={() => open(item.id)} leading={<Icon aria-hidden />}
            controlProps={{ 'data-testid': `settings-nav-${item.id}` }} />
        );
      })}
      <div className="flex-1" />
    </nav>
  );
}

/** The key of the way back, for a tooltip or a test. */
export const BACK_KEYS = keysFor('close.focused');
