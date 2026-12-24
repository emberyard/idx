import { aliasKey, aliasVersion, movedText, type ModelSeen, type SeenAlias } from '@idx/protocol/model-alias';
import { MODEL_ALIAS } from '@idx/protocol/config-model-alias';
import { useEffect } from 'react';
import { create } from 'zustand';
import { useClient } from '../store/context';

/** ticket 1860: the window's copy of the host's record of which exact model each alias last answered as. */
const useStore = create<{ seen: ModelSeen }>(() => ({ seen: {} }));

/** `key` changes when there may be something new (a turn ended, the picker opened); the host is asked again then. */
export function useModelSeen(key: unknown): ModelSeen {
  const client = useClient();
  useEffect(() => {
    void client.call('settings.get', {}).then((s) => { if (s?.modelSeen) useStore.setState({ seen: s.modelSeen }); }, () => undefined);
  }, [client, key]);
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
export function movedNotices(records: Record<string, SeenAlias> | undefined, accountId: string): Array<{ key: string; text: string }> {
  return Object.entries(records ?? {}).flatMap(([alias, r]) => {
    const text = r.change ? movedText(alias, r.change.model, r.change.was) : null;
    return text === null ? [] : [{ key: `${accountId}:${alias}:${r.change!.model}`, text }];
  });
}

/** The end line of the turn on which the alias moved; undefined on every other turn. */
export function turnMovedText(usage: { model?: string | undefined; requestedModel?: string | undefined; previousModel?: string | undefined } | undefined): string | undefined {
  const alias = usage?.previousModel ? aliasKey(usage.requestedModel) : null;
  return alias === null || !usage?.model ? undefined : movedText(alias, usage.model, usage.previousModel!) ?? undefined;
}
