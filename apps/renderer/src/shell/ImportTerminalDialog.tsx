import { PRODUCT_NAME, TERMINAL_CHATS } from '#config';
import { SquareTerminal } from 'lucide-react';
import { useState } from 'react';
import type { TerminalChat } from '../host/rpc';
import { relativeAge } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useActions, useClient, useIdx } from '../store/context';
import { projectLabel } from '../store/selectors';
import { AsyncBoundary, Button, Dialog, EmptyState, SkeletonList } from '../ui';

/**
 * ticket 63: project menu ▸ Import from terminal…: the Claude Code chats in this folder (newest first) that the app can
 * open. A chat the app already holds opens; any other is imported (its history read from the transcript), then opened.
 */
export function ImportTerminalDialog({ projectId, projectName, onClose }: { projectId: string | null; projectName: string; onClose(): void }) {
  const open = projectId !== null;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }} title="Import from terminal" description={`Claude Code chats in ${projectName}.`}>
      {projectId ? <TerminalChatList projectId={projectId} onDone={onClose} /> : null}
      <div className="flex justify-end p-4 pt-2">
        <Button variant="outline" onClick={onClose}>Close</Button>
      </div>
    </Dialog>
  );
}

function TerminalChatList({ projectId, onDone }: { projectId: string; onDone(): void }) {
  const client = useClient();
  const actions = useActions();
  const [opening, setOpening] = useState<string | null>(null);
  const list = useAsync(async () => {
    const rows = await client.call('session.terminalChats', { projectId, limit: TERMINAL_CHATS.listLimit });
    return [...(rows ?? [])].sort((a, b) => b.lastModified - a.lastModified);
  }, [client, projectId]);
  const rows = list.data ?? [];
  const now = Date.now();
  const openChat = async (chat: TerminalChat) => {
    setOpening(chat.providerSessionId);
    try { await actions.openTerminalChat(chat); } finally { setOpening(null); }
    onDone();
  };
  return (
    <div className="mt-3 max-h-composer-max overflow-y-auto border-y border-border">
      <AsyncBoundary status={list.status} error={list.error} isEmpty={rows.length === 0} onRetry={list.retry} errorTitle="Terminal chats didn't load"
        skeleton={<div className="p-4"><SkeletonList rows={3} rowClassName="h-control" label="Loading terminal chats" /></div>}
        empty={<EmptyState compact icon={SquareTerminal} title="No terminal chats for this folder yet." />}>
        <ul aria-label="Terminal chats" className="flex flex-col">
          {rows.map((c) => (
            <li key={c.providerSessionId} className="flex items-center gap-3 border-b border-border px-4 py-2 last:border-b-0">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{c.title || 'Untitled chat'}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {[relativeAge(now - c.lastModified), c.gitBranch, c.sessionId ? `open in ${PRODUCT_NAME}` : null].filter(Boolean).join(' · ')}
                </p>
                {c.firstPrompt ? <p className="truncate text-xs text-muted-foreground">{c.firstPrompt}</p> : null}
              </div>
              <Button size="xs" variant="outline" aria-label={`Open ${c.title || 'Untitled chat'}`} disabled={opening !== null}
                onClick={() => void openChat(c)}>Open</Button>
            </li>
          ))}
        </ul>
      </AsyncBoundary>
    </div>
  );
}

/** ticket 63 / ticket 113: Import from terminal…, opened from any place's menu (sidebar, strip, Home, ⌘K). */
export function ImportFromTerminal() {
  const importFor = useIdx((s) => s.importFor);
  const name = useIdx((s) => (s.importFor ? projectLabel(s.projects[s.importFor]) : ''));
  const actions = useActions();
  return <ImportTerminalDialog projectId={importFor} projectName={name} onClose={() => actions.openImport(null)} />;
}

