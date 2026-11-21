import { useMemo } from 'react';
import { View } from 'react-native';
import { AGENT_CHOICE_LABEL, CLI_MARK, PHONE_USAGE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { go, NO_FILTER, useApp, type InboxFilter } from './store';
import { MenuButton, type MenuGroup } from './kit';
import { SPACE } from './theme';

const V = PHONE_V2.copy;

/** The words for a CLI id. A kind nobody named reads as itself. */
export const cliName = (kind: string): string => (AGENT_CHOICE_LABEL as Readonly<Record<string, string>>)[kind] ?? (CLI_MARK.names as Readonly<Record<string, string>>)[kind] ?? kind;

/**
 * The Inbox filter menu: All, then a Project submenu and an Agent (CLI) submenu. Picking the one that is on turns it off.
 * Pure so a test can read it; `set` is the store's setter.
 */
export function filterGroups(filter: InboxFilter, projects: ReadonlyArray<{ id: string; name: string; quick?: boolean | undefined }>, kinds: readonly string[], set: (next: InboxFilter) => void): MenuGroup[] {
  return [
    { id: 'all', items: [{ id: 'all', title: V.inbox.all, on: !filter.projectId && !filter.kind, onPress: () => set(NO_FILTER) }] },
    { id: 'project', title: V.search.project, items: projects.filter((p) => !p.quick).map((p) => ({ id: `project:${p.id}`, title: p.name, on: filter.projectId === p.id, onPress: () => set({ ...filter, projectId: filter.projectId === p.id ? null : p.id }) })) },
    { id: 'cli', title: V.search.cli, items: kinds.map((k) => ({ id: `cli:${k}`, title: cliName(k), on: filter.kind === k, onPress: () => set({ ...filter, kind: filter.kind === k ? null : k }) })) },
  ];
}

/** The ⋯ menu: the screens that are no longer tabs. */
export function moreGroups(): MenuGroup[] {
  return [{ id: 'more', items: [
    { id: 'projects', title: V.projects.title, onPress: () => go({ name: 'projects' }) },
    { id: 'usage', title: PHONE_USAGE.copy.title, onPress: () => go({ name: 'usage' }) },
    { id: 'settings', title: PHONE_NATIVE.inbox.settings, onPress: () => go({ name: 'settings' }) },
  ] }];
}

/** IDX-1113 look pass: the list's menu button (Projects, Usage, Settings), a round glass disc at the left of the bar. */
export function InboxMenuButton() {
  const moreMenu = useMemo(() => moreGroups(), []);
  return <MenuButton glass icon="menu" label={V.inbox.more} groups={moreMenu} testID="inbox-more" />;
}

/** The filter (project, agent), a glass disc beside the search field. */
export function InboxFilterButton() {
  const filter = useApp((x) => x.inboxFilter);
  const projects = useApp((x) => x.projects);
  const sessions = useApp((x) => x.sessions);
  const kinds = useMemo(() => [...new Set(Object.values(sessions).map((s) => s.kind))].sort(), [sessions]);
  const filterMenu = useMemo(() => filterGroups(filter, projects, kinds, (next) => useApp.setState({ inboxFilter: next })), [filter, projects, kinds]);
  return <MenuButton glass icon="filter" label={V.inbox.filter} groups={filterMenu} testID="inbox-filter" marked={!!filter.projectId || !!filter.kind} />;
}

/** Filter and ⋯ (kept for the picture fixture). */
export function InboxHeaderActions() {
  const filter = useApp((x) => x.inboxFilter);
  const projects = useApp((x) => x.projects);
  const sessions = useApp((x) => x.sessions);
  const kinds = useMemo(() => [...new Set(Object.values(sessions).map((s) => s.kind))].sort(), [sessions]);
  const filterMenu = useMemo(() => filterGroups(filter, projects, kinds, (next) => useApp.setState({ inboxFilter: next })), [filter, projects, kinds]);
  const moreMenu = useMemo(() => moreGroups(), []);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.xs }}>
      <MenuButton icon="filter" label={V.inbox.filter} groups={filterMenu} testID="inbox-filter" marked={!!filter.projectId || !!filter.kind} />
      <MenuButton icon="more" label={V.inbox.more} groups={moreMenu} testID="inbox-more" />
    </View>
  );
}
