import { useEffect, useRef, useState } from 'react';
import {
  LAYOUT_EXPERIMENT_KEY, claudeColumnPx, claudeOpensPanel, readLayoutDirection, typeScalePx,
  workspaceSplits, type LayoutDirection,
} from '../lib/layoutExperiment';
import { useActions, useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';

export interface LayoutFrame { direction: LayoutDirection; split: boolean; width: number }

function readFrame(): LayoutFrame {
  const direction = readLayoutDirection(
    typeof location === 'undefined' ? '' : location.search,
    typeof localStorage === 'undefined' ? null : localStorage.getItem(LAYOUT_EXPERIMENT_KEY),
  );
  const width = typeof window === 'undefined' ? 1440 : window.innerWidth;
  return { direction, width, split: direction === 'workspace' && workspaceSplits(width) };
}

/** Paint the experiment on <html> and keep it in step with the window. Off leaves the document alone. */
export function applyLayoutExperiment(): LayoutFrame {
  const frame = readFrame();
  const root = document.documentElement;
  if (frame.direction === 'off') {
    delete root.dataset.layoutExp;
    delete root.dataset.expSplit;
    root.style.removeProperty('--exp-column');
    root.style.removeProperty('--exp-type');
    return frame;
  }
  root.dataset.layoutExp = frame.direction;
  if (frame.split) root.dataset.expSplit = '1';
  else delete root.dataset.expSplit;
  root.style.setProperty('--exp-column', frame.direction === 'claude' ? `${claudeColumnPx(frame.width)}px` : '100%');
  root.style.setProperty('--exp-type', `${typeScalePx(frame.width)}px`);
  return frame;
}

export function useLayoutExperiment(): LayoutFrame {
  const [frame, setFrame] = useState<LayoutFrame>({ direction: 'off', split: false, width: 1440 });
  useEffect(() => {
    const apply = () => setFrame(applyLayoutExperiment());
    (window as unknown as { __idxApplyLayout?: () => void }).__idxApplyLayout = apply;
    apply();
    window.addEventListener('resize', apply);
    return () => window.removeEventListener('resize', apply);
  }, []);
  return frame;
}

function chatHasWork(messages: { parts?: { type?: string }[] }[] | undefined): boolean {
  return (messages ?? []).some((m) => (m.parts ?? []).some((p) => p.type === 'tool_use' || p.type === 'files_changed' || p.type === 'worked'));
}

/**
 * Claude desktop: on a wide window, open Changes once per chat when that chat has work.
 * An empty chat never opens the pane (that pane was a blank "No changes").
 */
export function LayoutExperimentPanel({ frame }: { frame: LayoutFrame }) {
  const actions = useActions();
  const sessionId = useIdx(selectActiveSessionId);
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] : undefined));
  const hasWork = chatHasWork(messages);
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (frame.direction !== 'claude' || !sessionId) return;
    if (!claudeOpensPanel(frame.width, hasWork)) return;
    if (opened.current === sessionId) return;
    opened.current = sessionId;
    actions.openPanel('diff');
  }, [actions, frame.direction, frame.width, hasWork, sessionId]);
  return null;
}

/** Workspace: a live pane beside the chat. It names the chat and lists files this chat changed. */
export function WorkspaceCompanion() {
  const sessionId = useIdx(selectActiveSessionId);
  const session = useIdx((s) => (sessionId ? s.sessions[sessionId] : undefined));
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] : undefined));
  const projectName = useIdx((s) => (s.activeProjectId ? s.projects[s.activeProjectId]?.name : undefined));
  const files = new Map<string, string>();
  for (const m of messages ?? []) {
    for (const p of m.parts ?? []) {
      const part = p as { type?: string; files?: { path?: string; add?: number; del?: number }[]; path?: string; file_path?: string; input?: { file_path?: string; path?: string } };
      if (part.type === 'files_changed' && part.files) {
        for (const f of part.files) if (f.path) files.set(f.path, `+${f.add ?? 0} −${f.del ?? 0}`);
      }
      const path = part.file_path ?? part.path ?? part.input?.file_path ?? part.input?.path;
      if (part.type === 'tool_use' && typeof path === 'string') files.set(path, 'In this chat');
    }
  }
  const rows = [...files.entries()];
  return (
    <aside data-exp-companion aria-label="Changes" className="flex min-h-0 w-[min(42%,36rem)] shrink-0 flex-col border-l border-border bg-card text-foreground">
      <header className="flex items-baseline justify-between gap-3 border-b border-border px-4 py-3">
        <h2 className="text-sm font-medium">Changes</h2>
        <p className="truncate text-sm text-muted-foreground">{projectName ?? 'This project'}</p>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <p className="text-sm">{session?.title ?? 'This chat'}</p>
        {rows.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">No files changed in this chat yet. Steps and edits will show up here as they happen.</p>
        ) : (
          <ul className="mt-3 flex flex-col gap-2">
            {rows.map(([path, note]) => (
              <li key={path} className="flex items-baseline justify-between gap-3 rounded-md bg-background px-3 py-2">
                <span className="truncate font-mono text-sm">{path.split('/').pop()}</span>
                <span className="shrink-0 text-sm text-muted-foreground">{note}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
