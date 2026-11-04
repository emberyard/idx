import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { hrefOf, type Route } from '../app';
import { needsYou, usePhone } from '../store';
import { Icon, type IconName } from './icons';

const T = PHONE_WEB.copy.tabs;
type Tab = 'home' | 'projects' | 'usage' | 'settings';
const TABS: ReadonlyArray<{ id: Tab; route: Route; label: string; icon: IconName; v2?: true }> = [
  { id: 'home', route: { name: 'home' }, label: T.inbox, icon: 'inbox' },
  { id: 'projects', route: { name: 'projects' }, label: T.projects, icon: 'folder' },
  { id: 'usage', route: { name: 'usage' }, label: T.usage, icon: 'gauge', v2: true },
  { id: 'settings', route: { name: 'settings' }, label: T.settings, icon: 'gear', v2: true },
];

/**
 * IDX-922: the labelled bottom tab bar, the iPhone app's pattern (icon above a word, the current one in ink, Inbox carrying the
 * Needs-you count). Usage and Settings need a Mac with the new phone screens; an older Mac shows Inbox and Projects only.
 */
export function TabBar({ current, more }: { current: Tab; more: boolean }) {
  const count = usePhone((s) => needsYou(s).length);
  return (
    <nav className="tabbar" aria-label={PHONE_WEB.copy.title} data-testid="tabbar">
      {TABS.filter((t) => more || !t.v2).map((t) => {
        const on = t.id === current;
        const label = t.id === 'home' && count > 0 ? `${t.label}, ${count}` : t.label;
        return (
          <a key={t.id} className="tab" href={hrefOf(t.route)} aria-current={on ? 'page' : undefined} aria-label={label} data-testid={`tab-${t.id}`}>
            <span className="tab-icon"><Icon name={t.icon} />{t.id === 'home' && count > 0 ? <span className="tab-count" aria-hidden>{count}</span> : null}</span>
            <span className="tab-label" aria-hidden>{t.label}</span>
          </a>
        );
      })}
    </nav>
  );
}
