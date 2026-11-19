import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { attentionLoad, failingCheckIds } from '@idx/phone-core';
import { phoneOutbox } from './screens/ChatV2';
import { usePrs } from './ship';
import { goTab, useApp, type Tab } from './store';
import { Tabs, type IconName } from './kit';

const ICON: Readonly<Record<Tab, IconName>> = { inbox: 'inbox', projects: 'folder' };

/** DECISION-one-triage: the phone shows Inbox and Projects, same as the phone web.  */
const BAR: ReadonlyArray<(typeof PHONE_V2.tabs)[number]> = PHONE_V2.tabs.filter((t) => t.id === 'inbox' || t.id === 'projects');

/**
 * The list stops above the tab bar. A flex sibling was not enough: the scroll view painted through
 * the bar. The bar has a fixed height (icon row plus the home indicator) and the list is clipped to what is left.
 */
export function ShellFrame({ children }: { children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const bar = PHONE_V2.tabBarPt + insets.bottom;
  return (
    <View style={{ flex: 1 }} testID="shell-v2">
      <View style={{ flex: 1, minHeight: 0, overflow: 'hidden' }} collapsable={false}>{children}</View>
      <View style={{ height: bar }}>
        <TabBar />
      </View>
    </View>
  );
}

/**
 * Bottom tabs: Inbox and Projects, side by side. The count on Inbox uses the same accent as the primary button.
 */
export function TabBar() {
  const insets = useSafeAreaInsets();
  const tab = useApp((x) => x.tab);
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const projects = useApp((x) => x.projects);
  const snoozes = useApp((x) => x.snoozes);
  const conn = useApp((x) => x.conn);
  const prs = usePrs((x) => x.byChat);
  const count = attentionLoad({ sessions, attention, projects, snoozes }, {
    failingChecks: failingCheckIds(prs),
    failedSends: new Set(Object.keys(phoneOutbox.all())),
    macOffline: conn === 'offline',
  }).count;
  const items = BAR.map((t) => ({ id: t.id, label: t.label, icon: ICON[t.id as Tab], count: t.id === 'inbox' ? count : undefined }));
  return <Tabs variant="underline" items={items} value={tab} onChange={(id) => goTab(id as Tab)} bottomInset={insets.bottom} testID="tab-bar" />;
}

