import { ATTACH_MOVE } from '@idx/protocol/config-move-attachment';
import { useEffect } from 'react';
import { basename } from '../lib/fileUrl';
import { useClient, useIdxStore } from '../store/context';
import { sessionLabel } from '../store/selectors';
import { toast } from '../ui';
import { addToDraft } from './draftInsert';
import { kindFor } from '../composer/attachments';

/**
 * ticket 1764: a CLI (idx_chat_attach) put files in a chat's message box. Every window adds them to that chat's draft (the same path as the menu:
 * nothing is sent, a file already there is not added twice); the window that has focus says so once. Renders nothing.
 */
export function AttachDeliveryEngine(): null {
  const store = useIdxStore();
  const client = useClient();
  useEffect(() => client.on('ui.chatAttach', (e) => {
    const r = addToDraft(e.sessionId, e.paths.map((p) => ({ kind: kindFor(p, ''), path: p, name: basename(p) })));
    if (r.added === 0 || !document.hasFocus()) return;
    const chat = store.getState().sessions[e.sessionId];
    toast({ title: ATTACH_MOVE.copy.fromAgent(r.added, chat ? sessionLabel(chat) : ''), description: ATTACH_MOVE.copy.addedDescription, tone: 'success' });
  }), [store, client]);
  return null;
}
