import { LAUNCH_NOTES } from '@idx/protocol/config-default-on';
import { Info, X } from 'lucide-react';
import { dismissLaunchNote, useLaunchNotes } from '../store/launchNotes';
import { Button, IconButton } from '../ui';

/** ticket 1806: the quiet line(s) at the top of Home for what happened at launch; nothing floats over the page. */
export function LaunchNotes() {
  const notes = useLaunchNotes((s) => s.notes);
  if (notes.length === 0) return null;
  return (
    <ul data-testid="launch-notes" className="flex flex-col gap-1">
      {notes.map((n) => (
        <li key={n.id} data-launch-note={n.id} className="flex min-w-0 items-center gap-2 type-meta text-muted-foreground">
          <Info aria-hidden className="size-icon-sm shrink-0" />
          <span className="min-w-0 flex-1 truncate">{n.text}</span>
          {n.action ? <Button size="sm" variant="quiet" onClick={() => { n.action!.onClick(); dismissLaunchNote(n.id); }}>{n.action.label}</Button> : null}
          <IconButton size="sm" variant="quiet" label={LAUNCH_NOTES.dismiss} onClick={() => dismissLaunchNote(n.id)}><X /></IconButton>
        </li>
      ))}
    </ul>
  );
}
