import { Ellipsis } from 'lucide-react';
import { useState } from 'react';
import type { Project, Session } from '../host/rpc';
import { useOpenInTerminalConfirm } from '../chat/OpenInTerminalConfirm';
import { useChatActionOps } from '../chat/useChatActionOps';
import { useOpenInEntries } from '../lib/editor';
import { placeMenu, placeTargets } from '../shell/placeMenu';
import { sessionRowEntries } from '../sidebar/SessionRow';
import { useActions, useIdxStore } from '../store/context';
import { projectLabel, sessionLabel } from '../store/selectors';
import { DropdownMenu, IconButton } from '../ui';

/**
 * ticket 565: the ⋯ menu of a row in a list (the Projects page, the project browser): "Open in new window", Pin and the rest of the place menu
 * live here, never as a button beside Open, where a stray click opened a window. The same entries as the sidebar and the tab strip (placeMenu).
 */
/** ticket 639: Close project is offered where the project is open in this window (the Projects page lists closed ones too). */
const openHere = (s: { openByWindow: Record<string, string[]>; windowId: string }, id: string): boolean => (s.openByWindow[s.windowId] ?? []).includes(id);

export function ProjectRowMenu({ project }: { project: Project }) {
  const actions = useActions();
  const store = useIdxStore();
  const openIn = useOpenInEntries();
  const [open, setOpen] = useState(false);
  const label = `Project actions: ${projectLabel(project)}`;
  return (
    <DropdownMenu label="Project actions" align="end" open={open} onOpenChange={setOpen}
      entries={open ? placeMenu(project, actions, { openIn, places: placeTargets(store.getState(), project.id), ...(openHere(store.getState(), project.id) ? { close: () => actions.closeProject(project.id) } : {}) }) : []}
      trigger={(p) => <IconButton {...p} label={label} size="xs" variant="ghost-muted" data-row-menu><Ellipsis /></IconButton>} />
  );
}

/** ticket 565: a chat's ⋯ menu in the chat browser: the one chat-actions builder (Pop out to new window is an entry there), same as the sidebar row. */
export function ChatRowMenu({ session, rename }: { session: Session; rename: () => void }) {
  const actions = useActions();
  const store = useIdxStore();
  const handoff = useOpenInTerminalConfirm();
  const makeOps = useChatActionOps(handoff);
  const [open, setOpen] = useState(false);
  return (
    <>
      <DropdownMenu label="Chat actions" align="end" open={open} onOpenChange={setOpen}
        entries={open ? sessionRowEntries({ store, actions, makeOps, session, inFront: false, rename, openColumn: null, order: [] }) : []}
        trigger={(p) => <IconButton {...p} label={`Chat actions: ${sessionLabel(session)}`} size="xs" variant="ghost-muted" data-row-menu><Ellipsis /></IconButton>} />
      {handoff.dialog}
    </>
  );
}
