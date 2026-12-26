import { ACTION_COPY, keysFor, SETTINGS_NAV } from '#config';
import { useActions, useIdx } from '../store/context';
import { Row } from '../ui';
import { cn } from '../lib/cn';
import { navIcon } from './navIcons';
import { sessionLabel } from '../store/selectors';
import { defaultLook, lookFits, useSettingsLook, visibleLooks } from './look';
import { SettingsSearch } from './SettingsSearch';

/** The words of the way back: the Inbox, Projects, Activity, or "Back to chat" (the hover names the chat). */
export function useBackWords(): { label: string; full: string } {
  const ret = useIdx((s) => s.settingsReturn);
  const title = useIdx((s) => {
    const p = s.activeProjectId;
    const id = p ? s.activeSessionByProject[p] : null;
    const session = id ? s.sessions[id] : undefined;
    return session ? sessionLabel(session) : null;
  });
  const place = ret && ret !== 'chat' ? SETTINGS_NAV.copy.places[ret] ?? null : null;
  if (place) return { label: SETTINGS_NAV.copy.backTo(place), full: SETTINGS_NAV.copy.backTo(place) };
  return title ? { label: SETTINGS_NAV.copy.backToChat, full: SETTINGS_NAV.copy.backTo(title) } : { label: ACTION_COPY.backToChats, full: ACTION_COPY.backToChats };
}

/** The section list: search, then one row per area. */
export function SettingsNav() {
  const section = useIdx((s) => s.settingsSection);
  const actions = useActions();
  const active = useSettingsLook((s) => s.active);
  const lens = useSettingsLook((s) => s.lens);
  const current = active && lookFits(lens, section) && lens ? lens : defaultLook(section);
  const open = (id: typeof current) => {
    const spec = visibleLooks().find((item) => item.id === id);
    if (!spec) return;
    useSettingsLook.getState().set(spec.id);
    actions.openSettings(spec.section);
  };
  return (
    <nav aria-label="Settings" data-testid="settings-nav" className="flex h-full w-full flex-col bg-transparent px-2 py-2 text-foreground">
      <div className="flex flex-col pb-1"><SettingsSearch /></div>
      {visibleLooks().map((item) => {
        const Icon = navIcon(item.icon);
        const on = item.id === current;
        return (
          <Row key={item.id} variant="nav" size="sm" title={item.label} selected={on} onClick={() => open(item.id)} leading={<Icon aria-hidden />}
            controlProps={{ 'data-testid': `settings-nav-${item.id}`, className: cn('min-h-6.5 pr-2 pl-6 [&_[data-row-leading]]:size-3 [&_[data-row-leading]_svg]:size-3 [&_[data-row-title]]:text-meta', !on && '[&_[data-row-title]]:text-muted-foreground') }} />
        );
      })}
      <div className="flex-1" />
    </nav>
  );
}

/** The key of the way back, for a tooltip or a test. */
export const BACK_KEYS = keysFor('close.focused');
