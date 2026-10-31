import { SIDEBAR_ITEMS, SIDEBAR_LAYOUT, SIMPLER, type SidebarItemId } from '#config';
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

/**
 * ticket 737 (Simpler layout): the sidebar rows of Settings ▸ Chats. `main`: the one line under each chat (replaces the about line, the second
 * line and the "did" line) and the mode badge. `advanced`: the sections that can be hidden, the CLI mark on rows and Reset. Gone: the Watch
 * and Your turn filter switches (their stored values are kept).
 */
const ADVANCED_ITEMS: readonly SidebarItemId[] = ['chats', 'openProjects', 'archived', 'cliMark'];
export function SimplerSidebarRows({ part }: { part: 'main' | 'advanced' }) {
  const C = SIDEBAR_LAYOUT.copy;
  const items = usePrefs((p) => p.sidebarItems);
  const rowLine = usePrefs((p) => p.rowLine);
  const update = usePrefs((p) => p.update);
  const atDefault = usePrefs((p) => isDefaultLayout(p));
  const row = (i: (typeof SIDEBAR_ITEMS)[number]) => (
    <Row key={i.id} label={i.label} description={i.help}>
      <Switch aria-label={i.label} data-sidebar-item={i.id} checked={itemShown({ sidebarItems: items }, i.id)} onChange={(e) => setItemShown(i.id, e.target.checked)} />
    </Row>
  );
  if (part === 'main') {
    return (
      <>
        <Row label={SIMPLER.copy.rowLineLabel} description={SIMPLER.copy.rowLineHelp}>
          <Switch aria-label={SIMPLER.copy.rowLineLabel} data-setting="row-line" checked={rowLine !== false} onChange={(e) => update({ rowLine: e.target.checked ? null : false })} />
        </Row>
        {SIDEBAR_ITEMS.filter((i) => i.id === 'modeBadge').map(row)}
      </>
    );
  }
  return (
    <>
      {SIDEBAR_ITEMS.filter((i) => ADVANCED_ITEMS.includes(i.id)).map(row)}
      <Row label={C.reset} description={C.resetHelp}>
        <Button size="sm" variant="outline" disabled={atDefault} onClick={resetSidebarLayout}>{C.reset}</Button>
      </Row>
    </>
  );
}
