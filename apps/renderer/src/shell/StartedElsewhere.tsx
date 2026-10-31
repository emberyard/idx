import { CLI_MARK, OUTSIDE_CHATS } from '#config';
import { ChevronRight, SquareTerminal } from 'lucide-react';
import { useState } from 'react';
import type { OutsideChat, OutsideList, OutsidePreview } from '../host/rpc';
import { cn } from '../lib/cn';
import { relativeAge } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { setLab, useLab } from '../store/labs';
import { projectLabel } from '../store/selectors';
import { AgentMark } from '../ui/CliMark';
import { AsyncBoundary, Button, Dialog, EmptyState, SkeletonList } from '../ui';

const C = OUTSIDE_CHATS.copy;

/**
 * ticket 716 Chats started elsewhere (was ticket 63's Import from terminal…): the chats each CLI saved for this project's folder outside the
 * app, newest first: title, CLI, age, size. Preview reads one (read-only), Open here adopts it (the next send resumes it in the same
 * folder), Hide keeps it out of the list (Show again under "N hidden"). Without the Labs switch for this project only Claude Code chats
 * are listed, with one button to turn the switch on here. Opened from any place's menu, the sidebar row, or a ⌘K hit.
 */
export function StartedElsewhereDialog({ projectId, projectName, onClose }: { projectId: string | null; projectName: string; onClose(): void }) {
  return (
    <Dialog open={projectId !== null} onOpenChange={(o) => { if (!o) onClose(); }} title={C.title} description={C.description(projectName)} className="max-w-browser">
      {projectId ? <OutsideChatList projectId={projectId} onDone={onClose} /> : null}
    </Dialog>
  );
}

const countWords = (c: OutsideChat): string => (c.count === null ? C.countUnknown : c.countUnit === 'steps' ? C.steps(c.count) : C.messages(c.count));

function OutsideChatList({ projectId, onDone }: { projectId: string; onDone(): void }) {
  const client = useClient();
  const actions = useActions();
  const store = useIdxStore();
  const lab = useLab(OUTSIDE_CHATS.labId);
  const allowed = lab.allows({ projectId });
  const focus = useIdx((s) => s.importFocus);
  const [refresh, setRefresh] = useState(0);
  const [showHidden, setShowHidden] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const [previewOf, setPreviewOf] = useState<string | null>(focus ? `${focus.cli}:${focus.nativeId}` : null);
  const list = useAsync<OutsideList>(() => client.call('outside.list', { projectId, ...(refresh > 0 ? { refresh: true } : {}), ...(showHidden ? { includeHidden: true } : {}) }),
    [client, projectId, refresh, showHidden, allowed]);
  const data = list.data;
  const rows = data?.chats ?? [];
  const now = Date.now();
  const bump = () => store.setState((s) => ({ outsideRev: s.outsideRev + 1 }));
  const open = async (c: OutsideChat) => {
    setOpening(`${c.cli}:${c.nativeId}`);
    let done = false;
    try { done = await actions.openOutsideChat(c); } finally { setOpening(null); }
    if (done) onDone();
  };
  const hide = async (c: OutsideChat, hidden: boolean) => {
    await client.call('outside.hide', { projectId, cli: c.cli, nativeId: c.nativeId, hidden }).catch(() => null);
    bump();
    list.retry();
  };
  const turnOn = () => void setLab({ id: OUTSIDE_CHATS.labId, state: lab.state === 'on' ? 'on' : 'limited', projects: [...new Set([...(lab.row?.projects ?? []), projectId])] });
  return (
    <>
      {!allowed ? (
        <div data-outside-turn-on className="mx-4 mt-3 flex items-start gap-3 rounded-lg border border-border p-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{C.turnOnTitle}</p>
            <p className="text-xs text-muted-foreground">{C.turnOnBody}</p>
          </div>
          <Button size="xs" variant="outline" onClick={turnOn}>{C.turnOn}</Button>
        </div>
      ) : null}
      <div className="mt-3 max-h-composer-max min-h-0 overflow-y-auto overscroll-contain border-y border-border">
        <AsyncBoundary status={list.status} error={list.error} isEmpty={rows.length === 0} onRetry={list.retry} errorTitle={C.loadFailed}
          skeleton={<div className="p-4"><SkeletonList rows={3} rowClassName="h-control" label={C.title} /></div>}
          empty={<EmptyState compact icon={SquareTerminal} title={C.empty} />}>
          <ul aria-label={C.title} className="flex flex-col">
            {rows.map((c) => {
              const key = `${c.cli}:${c.nativeId}`;
              const expanded = previewOf === key;
              return (
                <li key={key} data-outside-chat={key} className="border-b border-border last:border-b-0">
                  <div className="flex items-center gap-3 px-4 py-2">
                    <AgentMark agent={c.cli} className="text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium" title={c.title}>{c.title}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {[relativeAge(now - c.lastModified), countWords(c), CLI_MARK.names[c.cli]].join(' · ')}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button size="xs" variant="ghost-muted" aria-expanded={expanded} aria-label={`${C.preview} ${c.title}`} onClick={() => setPreviewOf(expanded ? null : key)}>
                        <ChevronRight aria-hidden className={cn('transition-quick', expanded && 'rotate-90')} />{C.preview}
                      </Button>
                      {c.hidden ? (
                        <Button size="xs" variant="ghost-muted" onClick={() => void hide(c, false)}>{C.unhide}</Button>
                      ) : (
                        <Button size="xs" variant="ghost-muted" aria-label={`${C.hide} ${c.title}`} onClick={() => void hide(c, true)}>{C.hide}</Button>
                      )}
                      <Button size="xs" variant="outline" aria-label={`${C.open} ${c.title}`} disabled={opening !== null} onClick={() => void open(c)}>
                        {opening === key ? C.opening : C.open}
                      </Button>
                    </div>
                  </div>
                  {expanded ? <Preview projectId={projectId} chat={c} /> : null}
                </li>
              );
            })}
          </ul>
        </AsyncBoundary>
      </div>
      <div className="flex flex-wrap items-center gap-2 p-4 pt-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          {data && (data.hiddenCount > 0 || showHidden) ? (
            <button type="button" data-outside-hidden aria-expanded={showHidden} onClick={() => setShowHidden(!showHidden)}
              className="flex items-center gap-1 self-start rounded-md py-0.5 text-xs text-muted-foreground transition-quick hover:text-foreground">
              <ChevronRight aria-hidden className={cn('size-icon-status transition-quick', showHidden && 'rotate-90')} />{C.hiddenFold(data.hiddenCount)}
            </button>
          ) : null}
          {(data?.unreadable ?? []).map((u) => <p key={u.cli} data-outside-unreadable={u.cli} className="text-xs text-muted-foreground">{u.reason}</p>)}
        </div>
        <Button variant="ghost-muted" size="sm" onClick={() => setRefresh((n) => n + 1)}>{C.refresh}</Button>
        <Button variant="outline" size="sm" onClick={onDone}>Close</Button>
      </div>
    </>
  );
}

function Preview({ projectId, chat }: { projectId: string; chat: OutsideChat }) {
  const client = useClient();
  const p = useAsync<OutsidePreview>(() => client.call('outside.preview', { projectId, cli: chat.cli, nativeId: chat.nativeId }), [client, projectId, chat.cli, chat.nativeId]);
  const d = p.data;
  return (
    <div data-outside-preview className="mx-4 mb-3 max-h-tray-list-max overflow-y-auto overscroll-contain rounded-lg border border-border bg-muted p-3">
      <AsyncBoundary status={p.status} error={p.error} isEmpty={false} onRetry={p.retry} errorTitle={C.loadFailed}
        skeleton={<SkeletonList rows={2} rowClassName="h-control-sm" label={C.preview} />} empty={null}>
        {d && !d.readable ? (
          <div className="flex flex-col gap-1 text-xs text-muted-foreground">
            <p>{C.textNotReadable}</p>
            {d.note ? <p className="text-foreground">{d.note}</p> : null}
          </div>
        ) : d && d.messages.length === 0 ? <p className="text-xs text-muted-foreground">{C.previewEmpty}</p> : (
          <ol aria-label={`${C.preview} ${chat.title}`} className="flex flex-col gap-2">
            {d && d.omitted > 0 ? <li className="text-xs text-muted-foreground">{C.previewTruncated(d.messages.length)}</li> : null}
            {(d?.messages ?? []).map((m, i) => (
              <li key={i} className="min-w-0">
                <p className="text-2xs font-medium text-muted-foreground">{C.roles[m.role]}</p>
                <p className="whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]">{m.text}</p>
              </li>
            ))}
          </ol>
        )}
      </AsyncBoundary>
    </div>
  );
}

/** Mounted once per window: whichever place's menu, the sidebar row or ⌘K opens it. */
export function StartedElsewhere() {
  const importFor = useIdx((s) => s.importFor);
  const name = useIdx((s) => (s.importFor ? projectLabel(s.projects[s.importFor]) : ''));
  const actions = useActions();
  const store = useIdxStore();
  return <StartedElsewhereDialog projectId={importFor} projectName={name} onClose={() => { actions.openImport(null); store.setState((s) => ({ outsideRev: s.outsideRev + 1 })); }} />;
}
