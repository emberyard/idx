import { useMemo } from 'react';
import { AGENT_CHOICE_LABEL, CLI_MARK } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { go, NO_FILTER, useApp, type InboxFilter } from './store';
import { MenuButton, type MenuGroup } from './kit';

const V = PHONE_V2.copy;

/** The words for a CLI id. A kind nobody named reads as itself. */
export const cliName = (kind: string): string => (AGENT_CHOICE_LABEL as Readonly<Record<string, string>>)[kind] ?? (CLI_MARK.names as Readonly<Record<string, string>>)[kind] ?? kind;

/** The agent filter: All, then every agent that has a chat. Picking the one that is on turns it off. Pure so a test can read it; `set` is the store's setter. */
export function filterGroup(filter: InboxFilter, kinds: readonly string[], set: (next: InboxFilter) => void): MenuGroup {
  return { id: 'cli', title: PHONE_WORK.copy.filterAgent, items: [
    { id: 'all', title: V.inbox.all, on: !filter.kind, onPress: () => set(NO_FILTER) },
    ...kinds.map((k) => ({ id: `cli:${k}`, title: cliName(k), on: filter.kind === k, onPress: () => set({ kind: filter.kind === k ? null : k }) })),
  ] };
}

/** ticket 1904: the Work screen's one menu: Projects, the agent filter (with more than one agent to choose from), Settings (the limits are there). */
export function WorkMoreButton() {
  const filter = useApp((x) => x.inboxFilter);
  // One string, so a chat that changes does not draw the menu again.
  const names = useApp((x) => [...new Set(Object.values(x.sessions).filter((s) => !s.archived).map((s) => s.kind))].sort().join(' '));
  const groups = useMemo((): MenuGroup[] => {
    const kinds = names.split(' ').filter(Boolean);
    return [
      { id: 'projects', items: [{ id: 'projects', title: V.projects.title, onPress: () => go({ name: 'projects' }) }] },
      ...(kinds.length > 1 || filter.kind ? [filterGroup(filter, kinds, (next) => useApp.setState({ inboxFilter: next }))] : []),
      { id: 'settings', items: [{ id: 'settings', title: PHONE_NATIVE.inbox.settings, onPress: () => go({ name: 'settings' }) }] },
    ];
  }, [filter, names]);
  return <MenuButton icon="more" label={V.inbox.more} groups={groups} testID="inbox-more" marked={!!filter.kind} />;
}
