import { AGENT_SHOWN } from '#config';
import { FileText, Globe } from 'lucide-react';
import { revealInTree } from '../files/filesReveal';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { Button, Truncate } from '../ui';
import type { Shown } from './shownItems';

/** ticket 1948: the quiet line under an answer for what the agent wants seen. The panel opens only from this button. */
export function ShownLine({ shown, sessionId }: { shown: Shown; sessionId: string }) {
  const actions = useActions();
  const store = useIdxStore();
  const own = useIdx((s) => s.sessions[sessionId]?.projectId ?? null);
  const projectId = shown.projectId ?? own;
  const copy = AGENT_SHOWN.copy;
  const Icon = shown.type === 'page' ? Globe : FileText;
  const open = async (): Promise<void> => {
    if (!projectId) return;
    if (store.getState().activeProjectId !== projectId) await actions.openProject(projectId);
    if (shown.type === 'page') { actions.openUrlInPanel(projectId, shown.url); return; }
    actions.openPanel('files', 'files');
    revealInTree(projectId, shown.path, shown.dir);
  };
  return (
    <div data-shown-line={shown.type} className="flex min-w-0 items-center gap-2 type-meta text-muted-foreground">
      <Icon aria-hidden className="size-icon-sm shrink-0" />
      <Truncate text={shown.type === 'page' ? copy.page(shown.name) : copy.file(shown.name)} className="min-w-0" />
      <Button size="sm" variant="quiet" className="shrink-0" data-shown-open onClick={() => void open()}>{shown.type === 'page' ? copy.openBrowser : copy.open}</Button>
    </div>
  );
}
