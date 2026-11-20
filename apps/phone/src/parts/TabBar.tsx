import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { hrefOf, type Route } from '../app';
import { needsYou, usePhone } from '../store';
import { Icon, type IconName } from './icons';

const T = PHONE_WEB.copy.tabs;
type Tab = 'home' | 'projects';
const TABS: ReadonlyArray<{ id: Tab; route: Route; label: string; icon: IconName }> = [
  { id: 'home', route: { name: 'home' }, label: T.inbox, icon: 'inbox' },
  { id: 'projects', route: { name: 'projects' }, label: T.projects, icon: 'folder' },
];

/**
 * IDX-922: the labelled bottom tab bar, the iPhone app's pattern (icon above a word, the current one in ink, Inbox carrying the
 * Needs-you count). Settings opens from the gear on the Inbox. Usage lives in Settings: a third tab made the phone feel like a dashboard.
 */
export function TabBar({ current }: { current: Tab | null; more?: boolean }) {
  const count = usePhone((s) => needsYou(s).length);
  return (
    <nav className="tabbar" aria-label={PHONE_WEB.copy.title} data-testid="tabbar">
      <div className="tabbar-row">
      {TABS.map((t) => {
        const on = t.id === current;
        const label = t.id === 'home' && count > 0 ? `${t.label}, ${count}` : t.label;
        return (
          <a key={t.id} className="tab" href={hrefOf(t.route)} aria-current={on ? 'page' : undefined} aria-label={label} data-testid={`tab-${t.id}`}>
            <span className="tab-icon"><Icon name={t.icon} />{t.id === 'home' && count > 0 ? <span className="tab-count" aria-hidden>{count}</span> : null}</span>
            <span className="tab-label" aria-hidden>{t.label}</span>
          </a>
        );
      })}
      </div>
    </nav>
  );
}
