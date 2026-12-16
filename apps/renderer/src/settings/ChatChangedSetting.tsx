import { SETTINGS_CHANGED } from '@idx/protocol/config-control';
import { SETTING_HOMES } from '#config';
import { useEffect } from 'react';
import { useClient, useIdxStore } from '../store/context';
import { sessionLabel } from '../store/selectors';
import { toast } from '../ui';

/** The setting's own label where it has a Settings row, else its stored name. */
function settingName(key: string): string {
  const home = SETTING_HOMES[key];
  return home?.kind === 'setting' ? home.label : key;
}

/**
 * ticket 1747: a chat changed a host setting through the tools. Each window shows one quiet line, "<chat> changed <setting>", with Undo
 * (the same `mcp.undo` the change log in Settings uses). A change the person made carries no `by` and shows nothing. Renders nothing.
 */
export function ChatChangedSetting(): null {
  const client = useClient();
  const store = useIdxStore();
  useEffect(() => client.on('settings.changed', (ev) => {
    if (!ev.by) return;
    const { chatId, changeId } = ev.by;
    const s = store.getState().sessions[chatId];
    const chat = s ? sessionLabel(s) : SETTINGS_CHANGED.someChat;
    const setting = ev.keys.map(settingName).join(', ');
    toast({
      title: SETTINGS_CHANGED.line(chat, setting), line: true, undo: true,
      action: {
        label: SETTINGS_CHANGED.undo,
        onClick: () => {
          client.call('mcp.undo', { id: changeId }).then(
            () => { toast({ title: SETTINGS_CHANGED.undone, line: true }); },
            () => { toast({ title: SETTINGS_CHANGED.undoFailed, tone: 'error' }); },
          );
        },
      },
    });
  }), [client, store]);
  return null;
}
