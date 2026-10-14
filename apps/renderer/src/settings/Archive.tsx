import { Archive as ArchiveIcon } from 'lucide-react';
import { useActions } from '../store/context';
import { Button } from '../ui';

/** ticket 174: Settings ▸ Archive is only a way in; the Archive is one page (sidebar ▸ Archived, ⌘K ▸ Show archived). */
export function ArchiveSettings() {
  const actions = useActions();
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-sm text-muted-foreground">Archived projects, sandboxes and chats are hidden, never deleted. They all live on the Archive page, where you can search, restore and delete them.</p>
      <Button variant="outline" onClick={() => actions.openArchive()}><ArchiveIcon aria-hidden />Open the Archive</Button>
    </div>
  );
}
