import { useEffect } from 'react';
import { useActions, useClient, useIdx } from '../store/context';
import { GLOSSARY, RENDERER } from '#config';
import { addLaunchNote } from '../store/launchNotes';

/**
 * ticket 174: the host archives idle sandboxes when it starts (hidden, never deleted). Say so once, so nothing disappears
 * silently: the first window to ask gets the count, every other (and every later) ask gets 0.
 */
export function useIdleArchiveNotice(): void {
  const client = useClient();
  const actions = useActions();
  const ready = useIdx((s) => s.boot.status === 'ready');
  useEffect(() => {
    if (!ready) return;
    client.call('archive.takeNotice', {}).then((r) => {
      const empty = r?.emptyChats ?? 0;
      if (empty > 0) {
        addLaunchNote({
          id: 'archive-notice-empty',
          text: empty === 1 ? '1 empty chat archived' : `${empty} empty chats archived`,
          action: { label: 'View', onClick: () => actions.openArchive() },
        });
      }
      const n = r?.idleSandboxes ?? 0;
      if (n <= 0) return;
      addLaunchNote({
          id: 'archive-notice-sandbox',
          text: n === 1 ? '1 idle scratch folder archived' : `${n} idle scratch folders archived`,
          action: { label: 'View', onClick: () => actions.openArchivedProjects() },
      });
    }, () => undefined);
  }, [client, actions, ready]);
}
