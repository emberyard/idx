import { SIDEBAR_ITEMS, SIDEBAR_LAYOUT } from '#config';
import { usePrefs } from '../theme/prefs';
import { Button, Switch } from '../ui';
import { isDefaultLayout, itemShown, resetSidebarLayout, setItemShown } from '../sidebar/layout';
import { Row } from './parts';

/**
 * ticket 617, Settings ▸ General ▸ Sidebar: one switch per part of the sidebar that can be shown or hidden (sections, then chat-row details), the
 * calm default for each, and Reset (every part back to its default, sections back in the default order and open). The table is SIDEBAR_ITEMS.
 */
export function SidebarSettings() {
  const C = SIDEBAR_LAYOUT.copy;
  const items = usePrefs((p) => p.sidebarItems);
  const atDefault = usePrefs((p) => isDefaultLayout(p));
  return (
    <div data-sidebar-settings>
      <Row label={C.title} description={C.intro}><span /></Row>
      {SIDEBAR_ITEMS.map((i) => (
        <Row key={i.id} label={i.label} description={i.help}>
          <Switch aria-label={i.label} data-sidebar-item={i.id} checked={itemShown({ sidebarItems: items }, i.id)} onChange={(e) => setItemShown(i.id, e.target.checked)} />
        </Row>
      ))}
      <Row label={C.reset} description={C.resetHelp}>
        <Button size="sm" variant="outline" disabled={atDefault} onClick={resetSidebarLayout}>{C.reset}</Button>
      </Row>
    </div>
  );
}
