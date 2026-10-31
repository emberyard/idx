import { useEffect } from 'react';
import { tuned } from '../theme/prefs';
import { useActions, useClient, useIdx } from '../store/context';
import { GLOSSARY, RENDERER } from '#config';
import { toast } from '../ui';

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
        toast({
          title: empty === 1 ? '1 empty chat archived' : `${empty} empty chats archived`,
          description: `Chats that never got a message. Hidden, not deleted: restore them from ${GLOSSARY.archive}.`,
          durationMs: tuned('archiveToastMs'),
          action: { label: 'View', onClick: () => actions.openArchive() },
        });
      }
      const n = r?.idleSandboxes ?? 0;
      if (n <= 0) return;
      toast({
        title: n === 1 ? '1 idle sandbox archived' : `${n} idle sandboxes archived`,
        description: `Hidden, not deleted. Restore them any time from ${GLOSSARY.archive}.`,
        durationMs: tuned('archiveToastMs'),
        action: { label: 'View', onClick: () => actions.openArchive() },
      });
    }, () => undefined);
  }, [client, actions, ready]);
}
