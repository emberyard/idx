import { useEffect } from 'react';
import { useActions, useClient, useIdxStore } from '../store/context';
import { revealInTree } from './filesReveal';

/**
 * ticket 1789: a chat's idx_file_reveal. The window whose front project is the named one opens its Files panel with the tree opened down to the
 * path and its row marked, the same call "Reveal in Files" makes. It only shows: no preview opens, no file is touched. Renders nothing.
 */
export function FileRevealEngine(): null {
  const store = useIdxStore();
  const client = useClient();
  const actions = useActions();
  useEffect(() => client.on('ui.revealFile', (e) => {
    if (store.getState().activeProjectId !== e.projectId) return;
    actions.openPanel('files', 'files');
    revealInTree(e.projectId, e.path, e.dir);
  }), [store, client, actions]);
  return null;
}
