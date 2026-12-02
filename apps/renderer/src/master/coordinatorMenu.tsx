import { type MouseEvent, type KeyboardEvent, useMemo, useRef, useState } from 'react';
import { buildChatActions, coordinatorDraftFacts } from '../chat/chatActions';
import { buildChatMenu } from '../chat/chatMenu';
import { useChatActionOps } from '../chat/useChatActionOps';
import { useOpenInTerminalConfirm } from '../chat/OpenInTerminalConfirm';
import { preload } from '../host/preload';
import type { MenuEntry } from '../ui';
import { dragOutProps } from '../sidebar/RowActions';
import { isContextMenuKey } from '../lib/dom';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { poppedElsewhere } from '../store/selectors';
import { sessionRowEntries } from '../sidebar/SessionRow';
import { appMasterIdOf, masterIdOf } from './masterId';

/** ticket 1587: the CEO row (`app`) or a project's Team Lead row (`project`). */
export type CoordinatorScope = { kind: 'app' } | { kind: 'project'; projectId: string };

/**
 * ticket 1587: the row menu of a CEO / Team Lead row, from the one chat-actions builder (the same rows as a chat row: Pop out to new window, Open
 * beside, Rename, Stop; no Pin, Archive dimmed). A coordinator with no chat yet is a draft: it can still leave for its own window (by role, nothing is
 * created); everything else is dimmed. Returns what the row needs: the menu, its open state, rename state, drag-out props and the window it is in.
 */
export function useCoordinatorRow(scope: CoordinatorScope) {
  const actions = useActions();
  const store = useIdxStore();
  const handoff = useOpenInTerminalConfirm();
  const makeOps = useChatActionOps(handoff);
  const projectKey = scope.kind === 'project' ? scope.projectId : null;
  const sessionId = useIdx((s) => (scope.kind === 'app' ? appMasterIdOf(s.sessions) : masterIdOf(s.sessions, scope.projectId)));
  // Primitive reads only (an object made inside a selector would never settle).
  const ownProject = useIdx((s) => (sessionId ? s.sessions[sessionId]?.projectId ?? null : null));
  const fallbackProject = useIdx((s) => projectKey ?? s.activeProjectId ?? Object.keys(s.projects)[0] ?? '');
  const spec = useMemo(() => {
    const projectId = ownProject ?? fallbackProject;
    const master = scope.kind === 'app' ? ('app' as const) : ('project' as const);
    return { kind: 'session' as const, projectId, ref: { master } };
  }, [ownProject, fallbackProject, scope.kind]);
  const poppedViewId = useIdx((s) => (spec.projectId ? poppedElsewhere(s, spec)?.id ?? null : null));
  const canColumn = useIdx((s) => { const x = sessionId ? s.sessions[sessionId] : undefined; return !!x && s.columnFit >= 2 && s.activeProjectId === x.projectId && s.view === 'chat'; });
  const dots = useRef<HTMLButtonElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);

  const popOut = (): void => { if (poppedViewId) void preload().views.focus(poppedViewId); else if (spec.projectId) void actions.popOut(spec); };

  const entries = (active: boolean): MenuEntry[] => {
    const rename = (): void => setRenaming(true);
    const own = sessionId ? store.getState().sessions[sessionId] : undefined;
    if (own) {
      return sessionRowEntries({
        store, actions, makeOps, session: own, inFront: active, rename, openColumn: canColumn ? () => actions.openInColumn(own.id) : null, order: [],
      });
    }
    // No chat yet: the same builder with a draft's facts; only Pop out to new window (or Go to its window / Dock back) is on.
    const facts = coordinatorDraftFacts({ inFront: active, poppedViewId, inViewWindow: store.getState().windowKind === 'view' });
    const acts = buildChatActions('sidebar', facts, makeOps('', {
      rename, popOut, dockBack: (id) => void (id ? actions.dockBack(id) : actions.dockBack()),
      ...(poppedViewId ? { goToWindow: (id: string) => void preload().views.focus(id) } : {}),
    }));
    return buildChatMenu(acts, { inFront: active, order: [], extra: [], surface: 'sidebar' });
  };

  const rowProps = {
    // ticket 66: drag the row out of the window to open it in its own window (the same drag as a chat row).
    ...dragOutProps(scope.kind === 'app' ? 'CEO' : 'Team Lead', popOut),
    onContextMenu: (e: MouseEvent<HTMLElement>) => { e.preventDefault(); setMenuOpen(true); },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => { if (isContextMenuKey(e)) { e.preventDefault(); setMenuOpen(true); } },
  };
  return { sessionId, poppedViewId, dots, menuOpen, setMenuOpen, renaming, setRenaming, entries, rowProps };
}
