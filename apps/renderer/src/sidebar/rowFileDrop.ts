import { DROP_ON_ROW, FOLDER_DROP } from '#config';
import { type DragEvent, useState } from 'react';
import { chatTerminalTab } from '../chat/chatTerminalTab';
import { preload } from '../host/preload';
import type { Session } from '../host/rpc';
import { dragHasFiles, filesOf, foldersOf, readDrop } from '../lib/dropModel';
import { useActions, useIdxStore } from '../store/context';
import { isAntigravityAgent } from '../store/profiles';
import { selectActiveSessionId } from '../store/selectors';
import { toast } from '../ui';

type Handlers = { onDragOver?: (e: DragEvent<HTMLElement>) => void; onDrop?: (e: DragEvent<HTMLElement>) => void };

/**
 * ticket 1879: files dropped on a chat row open that chat with the files in its message box. Nothing is sent. A row drag (reorder) carries
 * no files and goes on to `inner`; a folder keeps what it does anywhere else in the window (WindowDrop opens it as a project).
 */
export function useRowFileDrop<T extends Handlers>(session: Session, inner: T) {
  const actions = useActions();
  const store = useIdxStore();
  const [over, setOver] = useState(false);
  const terminalOnly = (): boolean => {
    const st = store.getState();
    return session.kind === 'shell' || session.handoff !== undefined || chatTerminalTab(st, session.projectId, session.id) !== undefined
      || isAntigravityAgent(st.profiles.find((p) => p.id === session.profileId));
  };
  return {
    ...inner,
    [FOLDER_DROP.ownerAttr]: FOLDER_DROP.rowOwner,
    'data-file-over': over ? '' : undefined,
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!dragHasFiles(e.dataTransfer)) { inner.onDragOver?.(e); return; }
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
      setOver(true);
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); },
    onDrop: (e: DragEvent<HTMLElement>) => {
      setOver(false);
      if (!dragHasFiles(e.dataTransfer)) { inner.onDrop?.(e); return; }
      const dropped = readDrop(e.dataTransfer, (f) => preload().pathForFile(f));
      if (foldersOf(dropped).length > 0) return;
      e.preventDefault();
      e.stopPropagation();
      if (terminalOnly()) { toast({ title: DROP_ON_ROW.terminalOnly, tone: 'warning' }); return; }
      const paths = filesOf(dropped).map((f) => f.path).filter((p) => p !== '');
      const skipped = dropped.length - paths.length;
      if (dropped.length === 0) return;
      void actions.openChat(session.projectId, session.id).then(() => {
        // A chat shown in another window is focused there: its box is not this one.
        if (selectActiveSessionId(store.getState()) === session.id) actions.attachToComposer(paths, skipped);
        else toast({ title: DROP_ON_ROW.elsewhere, tone: 'warning' });
      });
    },
  };
}

/** The row while files are over it. */
export const FILE_OVER = 'data-[file-over]:outline-2 data-[file-over]:outline-dashed data-[file-over]:-outline-offset-2 data-[file-over]:outline-ring';
