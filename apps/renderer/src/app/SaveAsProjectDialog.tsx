import { useRef } from 'react';
import { useActions, useIdx } from '../store/context';
import { projectLabel } from '../store/selectors';
import { Button, Dialog } from '../ui';

export const SAVE_AS_PROJECT_TITLE = 'Save as project?';

/**
 * ticket 66: one quick chat = one conversation. ⌘T or Fork in a quick chat (and its ⋯ ▸ Save as project…) ask here first.
 * "Save as project" keeps the folder where it is (every chat in it keeps resuming); "Move to a folder…" moves it out of
 * the app's quick-chat folder first (Save as project before ticket 66).
 */
export function SaveAsProjectDialog() {
  const ask = useIdx((s) => s.saveAsProject);
  const name = useIdx((s) => (s.saveAsProject ? projectLabel(s.projects[s.saveAsProject.projectId]) : ''));
  const actions = useActions();
  const primary = useRef<HTMLButtonElement>(null);
  const reason = ask?.then === 'new-chat' ? 'A quick chat holds one conversation. To start another chat next to it, save it as a project.'
    : ask && typeof ask.then === 'object' ? 'A quick chat holds one conversation. To fork it, save it as a project first.'
    : 'A project can hold several chats. Its files stay where they are.';
  const primaryLabel = ask?.then === 'new-chat' ? 'Save and start a chat' : ask && typeof ask.then === 'object' ? 'Save and fork' : 'Save as project';
  return (
    <Dialog open={ask !== null} onOpenChange={(o) => { if (!o) void actions.answerSaveAsProject('cancel'); }}
      title={SAVE_AS_PROJECT_TITLE} description={`“${name}”. ${reason}`} initialFocusRef={primary}>
      <div className="flex items-center gap-2 p-4">
        <Button variant="ghost" className="mr-auto" onClick={() => void actions.answerSaveAsProject('move')}>Move to a folder…</Button>
        <Button variant="outline" onClick={() => void actions.answerSaveAsProject('cancel')}>Cancel</Button>
        <Button ref={primary} onClick={() => void actions.answerSaveAsProject('in-place')}>{primaryLabel}</Button>
      </div>
    </Dialog>
  );
}
