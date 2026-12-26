import { aliasKey, aliasVersion, movedText, type ModelSeen, type SeenAlias } from '@idx/protocol/model-alias';
import { MODEL_ALIAS } from '@idx/protocol/config-model-alias';
import { useCallback, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { useClient } from '../store/context';
import { useCatchUp } from '../store/resync';
import { usePrefs } from '../theme/prefs';

/** ticket 1860: the window's copy of the host's record of which exact model each alias last answered as. */
const useStore = create<{ seen: ModelSeen }>(() => ({ seen: {} }));

/** `key` changes when there may be something new (a turn ended, the picker opened); the host is asked again then. */
export function useModelSeen(key: unknown): ModelSeen {
  const client = useClient();
  const read = useCallback(async () => { const s = await client.call('settings.get', {}); if (s?.modelSeen) useStore.setState({ seen: s.modelSeen }); }, [client]);
  useEffect(() => { void read().catch(() => undefined); }, [read, key]);
  useCatchUp('model-seen', read);
  return useStore((s) => s.seen);
}

/** The quiet "· 5.6" beside a name that says no version; null for a name that already has one, an exact id, or nothing reported yet. */
export function besideAlias(name: string, value: string | null | undefined, records: Record<string, SeenAlias> | undefined): string | null {
  const alias = aliasKey(value);
  if (alias === null || /\b\d{1,2}(\.\d+)?\b/.test(name)) return null;
  const version = aliasVersion(alias, records?.[alias]?.model);
  return version === null ? null : MODEL_ALIAS.copy.beside(version);
}

/** The picker's lines for aliases that moved, each with the key that marks it as read. */
function movedNotices(records: Record<string, SeenAlias> | undefined, accountId: string): Array<{ key: string; text: string }> {
  return Object.entries(records ?? {}).flatMap(([alias, r]) => {
    const text = r.change ? movedText(alias, r.change.model, r.change.was) : null;
    return text === null ? [] : [{ key: `${accountId}:${alias}:${r.change!.model}`, text }];
  });
}

/**
 * What a model picker says once: the aliases that moved on since a picker was last looked at. The lines stay while it is open; closing it marks
 * them read. `name` stands behind the line where the agent has several accounts.
 */
export function useMovedNotices(seen: ModelSeen, accounts: ReadonlyArray<{ id: string; name?: string | undefined }>): Array<{ key: string; text: string }> {
  const [readBefore] = useState(() => usePrefs.getState().modelNoticesSeen);
  const notices = accounts.flatMap((a) => movedNotices(seen[a.id], a.id).map((n) => ({ key: n.key, text: a.name ? `${n.text} \u00b7 ${a.name}` : n.text }))).filter((n) => !readBefore.includes(n.key));
  const keys = useRef<string[]>([]);
  keys.current = notices.map((n) => n.key);
  useEffect(() => () => {
    if (keys.current.length === 0) return;
    const prefs = usePrefs.getState();
    prefs.update({ modelNoticesSeen: [...new Set([...prefs.modelNoticesSeen, ...keys.current])].slice(-40) });
  }, []);
  return notices;
}

/** The end line of the turn on which the alias moved; undefined on every other turn. */
export function turnMovedText(usage: { model?: string | undefined; requestedModel?: string | undefined; previousModel?: string | undefined } | undefined): string | undefined {
  const alias = usage?.previousModel ? aliasKey(usage.requestedModel) : null;
  return alias === null || !usage?.model ? undefined : movedText(alias, usage.model, usage.previousModel!) ?? undefined;
}
