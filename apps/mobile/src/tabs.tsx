import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { useAttentionCount } from './attention';
import { go, goTab, useApp, type Tab } from './store';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { Icon, Press, Tabs, type IconName } from './kit';
import { HIT, SPACE, useTheme } from './theme';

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
 * Bottom tabs: Inbox and Projects, side by side, and New chat at the right end (IDX-1256: the one action you start from sits where the
 * thumb is, never over a card). The count on Inbox is the Needs you amber, a status, not the accent.
 */
export function TabBar() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const tab = useApp((x) => x.tab);
  const count = useAttentionCount();
  const items = BAR.map((t) => ({ id: t.id, label: t.label, icon: ICON[t.id as Tab], count: t.id === 'inbox' ? count : undefined }));
  const compose = (
    <Press label={PHONE_NATIVE.inbox.compose} onPress={() => go({ name: 'new-chat' })} testID="tab-new-chat" hitSlop={0}
      style={{ width: HIT, height: HIT, borderRadius: HIT / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: c.accent }}>
      <Icon name="compose" color={c['on-accent']} size={PHONE_V2.tabIconPt - SPACE.xs} />
    </Press>
  );
  return <Tabs variant="underline" items={items} value={tab} onChange={(id) => goTab(id as Tab)} bottomInset={insets.bottom} testID="tab-bar" trailing={compose} />;
}

