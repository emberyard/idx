import { useMemo } from 'react';
import { useMaybeChat } from '../details/useMaybeChat';
import { useActions, useIdx } from '../store/context';
import type { FileOpenDeps } from './openFile';

/** Where a file opens from here: the chat in front (its Details panel), its project and folder. `over` replaces any of it (the transcript's own provider knows its project). */
export function useFileDeps(over: { chat?: string | null; projectId?: string | null; root?: string } = {}): FileOpenDeps {
  const actions = useActions();
  const inFront = useMaybeChat();
  const chat = over.chat === undefined ? inFront : over.chat;
  const projectId = useIdx((s) => over.projectId !== undefined ? over.projectId : chat ? s.sessions[chat]?.projectId ?? null : s.activeProjectId);
  const root = useIdx((s) => over.root ?? (projectId ? s.projects[projectId]?.path ?? '' : ''));
  return useMemo(() => ({ actions, chat, projectId, root }), [actions, chat, projectId, root]);
}
