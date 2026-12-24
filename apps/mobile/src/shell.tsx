import { useMemo } from 'react';
import { AGENT_CHOICE_LABEL, CLI_MARK, PHONE_USAGE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { go, NO_FILTER, useApp, type InboxFilter } from './store';
import { MenuButton, type MenuGroup } from './kit';

const V = PHONE_V2.copy;

/** The words for a CLI id. A kind nobody named reads as itself. */
export const cliName = (kind: string): string => (AGENT_CHOICE_LABEL as Readonly<Record<string, string>>)[kind] ?? (CLI_MARK.names as Readonly<Record<string, string>>)[kind] ?? kind;

/**
 * The Inbox filter choices: All, then a Project submenu and an Agent (CLI) submenu. Picking the one that is on turns it off.
 * Pure so a test can read it; `set` is the store's setter.
 */
export function filterGroups(filter: InboxFilter, projects: ReadonlyArray<{ id: string; name: string; quick?: boolean | undefined }>, kinds: readonly string[], set: (next: InboxFilter) => void): MenuGroup[] {
  return [
    { id: 'all', items: [{ id: 'all', title: V.inbox.all, on: !filter.projectId && !filter.kind, onPress: () => set(NO_FILTER) }] },
    { id: 'project', title: V.search.project, items: projects.filter((p) => !p.quick).map((p) => ({ id: `project:${p.id}`, title: p.name, on: filter.projectId === p.id, onPress: () => set({ ...filter, projectId: filter.projectId === p.id ? null : p.id }) })) },
    { id: 'cli', title: V.search.cli, items: kinds.map((k) => ({ id: `cli:${k}`, title: cliName(k), on: filter.kind === k, onPress: () => set({ ...filter, kind: filter.kind === k ? null : k }) })) },
  ];
}

/** The ⋯ menu's screens. */
export function moreGroups(): MenuGroup[] {
  return [{ id: 'more', items: [
    { id: 'usage', title: PHONE_USAGE.copy.title, onPress: () => go({ name: 'usage' }) },
    { id: 'settings', title: PHONE_NATIVE.inbox.settings, onPress: () => go({ name: 'settings' }) },
  ] }];
}

/** Ticket 1899: the Inbox's one More menu: the filter (project, agent), then Usage and Settings. */
export function InboxMoreButton() {
  const filter = useApp((x) => x.inboxFilter);
  const projects = useApp((x) => x.projects);
  const sessions = useApp((x) => x.sessions);
  const kinds = useMemo(() => [...new Set(Object.values(sessions).map((s) => s.kind))].sort(), [sessions]);
  const groups = useMemo(() => [...filterGroups(filter, projects, kinds, (next) => useApp.setState({ inboxFilter: next })), ...moreGroups()], [filter, projects, kinds]);
  return <MenuButton icon="more" label={V.inbox.more} groups={groups} testID="inbox-more" marked={!!filter.projectId || !!filter.kind} />;
}
