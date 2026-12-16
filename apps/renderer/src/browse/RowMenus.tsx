import { ACTION_COPY, DANGER_DIALOGS, LIMIT_CONTINUE, OUTPUTS, PROJECTS_PAGE } from '#config';
import { LimitOrderDialog } from './LimitOrder';
import { folderShown } from '@idx/protocol/config';
import { Ellipsis, FolderOpen, MessageSquare, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Project, Session } from '../host/rpc';
import { useOpenInTerminalConfirm } from '../chat/OpenInTerminalConfirm';
import { useChatActionOps } from '../chat/useChatActionOps';
import { useOpenInEntries } from '../lib/editor';
import { placeMenu, placeTargets } from '../shell/placeMenu';
import { sessionRowEntries } from '../sidebar/SessionRow';
import { preload } from '../host/preload';
import { useActions, useClient, useIdxStore } from '../store/context';
import { isSandbox, projectLabel, sessionLabel } from '../store/selectors';
import { Button, Dialog, DialogFooter, DropdownMenu, IconButton, Input, type MenuEntry, toast, TruncatePath } from '../ui';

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
      trigger={(p) => <IconButton {...p} label={label} size="xs" variant="quiet" data-row-menu><Ellipsis /></IconButton>} />
  );
}

/** ticket 565: a chat's ⋯ menu in the chat browser: the one chat-actions builder (Pop out to new window is an entry there), same as the sidebar row. */
export function ChatRowMenu({ session, rename, extra }: { session: Session; rename: () => void; /** ticket 1587: entries the page adds after the builder's (a separator first). */ extra?: MenuEntry[] }) {
  const actions = useActions();
  const store = useIdxStore();
  const handoff = useOpenInTerminalConfirm();
  const makeOps = useChatActionOps(handoff);
  const [open, setOpen] = useState(false);
  return (
    <>
      <DropdownMenu label="Chat actions" align="end" open={open} onOpenChange={setOpen}
        entries={open ? [...sessionRowEntries({ store, actions, makeOps, session, inFront: false, rename, openColumn: null, order: [] }), ...(extra?.length ? [{ kind: 'separator' as const, id: 'page-extra-sep' }, ...extra] : [])] : []}
        trigger={(p) => <IconButton {...p} label={`Chat actions: ${sessionLabel(session)}`} size="xs" variant="quiet" data-row-menu><Ellipsis /></IconButton>} />
      {handoff.dialog}
    </>
  );
}

/** The entry with this id anywhere in a menu (the place menu's colour, trust, pin and archive rows are reused, never copied). */
function findEntry(entries: readonly MenuEntry[], id: string): MenuEntry | undefined {
  for (const e of entries) {
    if (e.id === id) return e;
    if (e.kind === 'item' && e.submenu) { const hit = findEntry(e.submenu, id); if (hit) return hit; }
  }
  return undefined;
}

type RestartChoice = 'follow' | 'on' | 'off';
type HitChoice = 'follow' | 'ask' | 'auto';

/**
 * ticket 1165 (wave 4): the ⋯ menu of a row in the Projects table. Open in new window, All chats…, Rename, Colour, Pin, Trust…, After a restart
 * (Follow / Continue / Don't), Archive, Remove from list…, Reveal in Finder. Colour, Trust, Pin and Archive are the place menu's own rows.
 * Remove from list… asks first: the project leaves the app (a sandbox's own folder is deleted), a folder you added is never touched.
 */
export function ProjectManageMenu({ project, onAllChats }: { project: Project; onAllChats: () => void }) {
  const actions = useActions();
  const store = useIdxStore();
  const client = useClient();
  const openIn = useOpenInEntries();
  const [open, setOpen] = useState(false);
  const [restart, setRestart] = useState<RestartChoice>('follow');
  const [hit, setHit] = useState<HitChoice>('follow');
  const [orderOpen, setOrderOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const name = projectLabel(project);
  const sandbox = isSandbox(project);
  // The per-project restart choice is read when the menu opens, never at render time of a hundred rows.
  useEffect(() => {
    if (!open) return;
    let live = true;
    void client.call('settings.get', {}).then((r) => {
      const v = r.autoContinueByProject?.[project.id];
      const mode = r.limitOnHitByProject?.[project.id];
      if (live) {
        setRestart(v === undefined ? 'follow' : v ? 'on' : 'off');
        setHit(mode === 'ask' || mode === 'auto' ? mode : 'follow');
      }
    }, () => undefined);
    return () => { live = false; };
  }, [open, client, project.id]);
  const chooseRestart = (v: RestartChoice) => {
    setRestart(v);
    void client.call('settings.get', {}).then((r) => {
      const next = { ...(r.autoContinueByProject ?? {}) };
      if (v === 'follow') delete next[project.id]; else next[project.id] = v === 'on';
      return client.call('settings.set', { autoContinueByProject: next });
    }).catch((err: unknown) => toast({ title: "Setting wasn't saved", description: err instanceof Error ? err.message : String(err), tone: 'error' }));
  };
  const chooseHit = (v: HitChoice) => {
    setHit(v);
    void client.call('settings.get', {}).then((r) => {
      const next = { ...(r.limitOnHitByProject ?? {}) };
      if (v === 'follow') delete next[project.id]; else next[project.id] = v;
      return client.call('settings.set', { limitOnHitByProject: next });
    }).catch((err: unknown) => toast({ title: "Setting wasn't saved", description: err instanceof Error ? err.message : String(err), tone: 'error' }));
  };
  const place = open ? placeMenu(project, actions, { openIn: () => [], places: placeTargets(store.getState(), project.id) }) : [];
  const pick = (id: string): MenuEntry[] => { const e = findEntry(place, id); return e ? [e] : []; };
  const entries: MenuEntry[] = open ? [
    { kind: 'item', id: 'new-window', label: ACTION_COPY.openNewWindow, onSelect: () => void actions.openProjectWindow(project.id) },
    { kind: 'item', id: 'all-chats', label: PROJECTS_PAGE.allChats, icon: MessageSquare, onSelect: onAllChats },
    { kind: 'item', id: 'outputs', label: OUTPUTS.copy.command, onSelect: () => actions.openOutputs(project.id) },
    { kind: 'separator', id: 'sep-organise' },
    { kind: 'item', id: 'rename', label: PROJECTS_PAGE.renameTitle + '\u2026', icon: Pencil, onSelect: () => setRenaming(true) },
    ...pick('colour'),
    ...pick('unpin'), ...pick('pin'),
    ...pick('trust'),
    { kind: 'item', id: 'after-restart', label: PROJECTS_PAGE.afterRestart, onSelect: () => undefined,
      submenu: PROJECTS_PAGE.afterRestartChoices.map((c): MenuEntry => ({ kind: 'item', id: `restart-${c.id}`, label: c.label, checked: restart === c.id, onSelect: () => chooseRestart(c.id) })) },
    { kind: 'item', id: 'on-hit', label: LIMIT_CONTINUE.projectMode, onSelect: () => undefined,
      submenu: [
        { kind: 'item', id: 'hit-follow', label: LIMIT_CONTINUE.follow, checked: hit === 'follow', onSelect: () => chooseHit('follow') },
        { kind: 'item', id: 'hit-ask', label: LIMIT_CONTINUE.ask, checked: hit === 'ask', onSelect: () => chooseHit('ask') },
        { kind: 'item', id: 'hit-auto', label: LIMIT_CONTINUE.auto, checked: hit === 'auto', onSelect: () => chooseHit('auto') },
      ] },
    { kind: 'item', id: 'fallback-order', label: LIMIT_CONTINUE.projectOrder, onSelect: () => setOrderOpen(true) },
    { kind: 'item', id: 'reveal', label: PROJECTS_PAGE.reveal, icon: FolderOpen, onSelect: () => void preload().revealInFinder(project.path) },
    { kind: 'separator', id: 'sep-end' },
    ...pick('archive'), ...pick('discard'),
    { kind: 'item', id: 'remove', label: sandbox ? PROJECTS_PAGE.deleteSandbox : PROJECTS_PAGE.removeFromList, icon: Trash2, destructive: true, onSelect: () => setRemoving(true) },
  ] : [];
  // ticket 1183 r2: icons on some items only put the labels on two edges: this menu has none (the words carry it).
  const plain = entries.map((e): MenuEntry => { if (e.kind !== 'item' || !('icon' in e)) return e; const { icon: _icon, ...rest } = e; return rest as MenuEntry; });
  return (
    <>
      <DropdownMenu label="Project actions" align="end" open={open} onOpenChange={setOpen} entries={plain}
        trigger={(p) => <IconButton {...p} label={`Project actions: ${name}`} size="xs" variant="quiet" data-row-menu><Ellipsis /></IconButton>} />
      {renaming ? <RenameDialog project={project} onClose={() => setRenaming(false)} /> : null}
      {removing ? <RemoveDialog project={project} onClose={() => setRemoving(false)} /> : null}
      {orderOpen ? <LimitOrderDialog projectId={project.id} onClose={() => setOrderOpen(false)} /> : null}
    </>
  );
}

function RenameDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const actions = useActions();
  const [value, setValue] = useState(projectLabel(project));
  const input = useRef<HTMLInputElement>(null);
  const save = () => { const v = value.trim(); if (v) void actions.renameProject(project.id, v); onClose(); };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} title={PROJECTS_PAGE.renameTitle} initialFocusRef={input}>
      <form className="flex flex-col gap-3 px-4 pb-1" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Input ref={input} aria-label={PROJECTS_PAGE.renameLabel} value={value} onChange={(e) => setValue(e.target.value)} />
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose}>{DANGER_DIALOGS.cancel}</Button>
          <Button type="submit" disabled={value.trim() === ''}>{PROJECTS_PAGE.renameSave}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

/** Remove from list: the project is archived, then deleted from the app (the host deletes only what is archived). Never one keypress: Cancel has focus. */
function RemoveDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const client = useClient();
  const store = useIdxStore();
  const cancel = useRef<HTMLButtonElement>(null);
  const D = DANGER_DIALOGS.archiveDelete;
  const name = projectLabel(project);
  const sandbox = isSandbox(project);
  const run = async () => {
    onClose();
    try {
      await client.call('project.archive', { projectId: project.id });
      await client.call('project.delete', { projectId: project.id });
      store.setState((s) => { const { [project.id]: _gone, ...rest } = s.projects; return { projects: rest, archiveRev: s.archiveRev + 1 }; });
      toast({ title: `${sandbox ? 'Deleted' : 'Removed'} \u201c${name}\u201d`, tone: 'success' });
    } catch (e) {
      toast({ title: `Couldn't remove \u201c${name}\u201d`, description: e instanceof Error ? e.message : String(e), tone: 'error' });
    }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} severity="danger" title={sandbox ? D.deleteTitle(name) : D.removeTitle(name)}
      description={sandbox ? D.deleteLost() : D.removeLost(project.path)} initialFocusRef={cancel}>
      {project ? <p className="flex min-w-0 gap-1 px-4 pt-2 text-sm text-muted-foreground" data-testid="remove-folder"><span className="shrink-0">{D.folderLabel}:</span><TruncatePath path={folderShown(project.path)} className="font-mono text-foreground" /></p> : null}
      <DialogFooter>
        <Button ref={cancel} variant="secondary" onClick={onClose}>{DANGER_DIALOGS.cancel}</Button>
        <Button variant="danger" solid onClick={() => void run()}>{sandbox ? D.deleteConfirm : D.removeConfirm}</Button>
      </DialogFooter>
    </Dialog>
  );
}
