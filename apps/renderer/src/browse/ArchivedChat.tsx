import { ALL_CHATS, HISTORY, LAYOUT, SEARCH } from '#config';
import { MessagesSquare } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { sessionEntry } from '../archive/entries';
import { useArchiveOps } from '../archive/useArchive';
import { LazyMarkdown } from '../chat/LazyMarkdown';
import { buildTimeline } from '../chat/timeline';
import type { Message, Project, Session } from '../host/rpc';
import { cn } from '../lib/cn';
import { useActions, useClient, useIdx } from '../store/context';
import type { ArchivedRead } from '../store/store';
import { isQuickChat, projectLabel, sessionLabel } from '../store/selectors';
import { Button, Dialog, EmptyState } from '../ui';

const R = ALL_CHATS.copy.reader;

/**
 * ticket 1946: an archived chat, read only. It reads the stored messages and nothing else: it opens no project, starts no agent and writes nothing, so
 * looking never restores. Restore is the one button that brings the chat (and its project, if that is archived too) back.
 */
export function ArchivedChat() {
  const target = useIdx((s) => s.archivedRead);
  return target ? <Reader key={`${target.projectId}:${target.sessionId ?? ''}:${target.messageId ?? ''}`} target={target} /> : null;
}

interface Loaded { session: Session; project: Project | undefined; messages: Message[]; more: boolean }

function Reader({ target }: { target: ArchivedRead }) {
  const client = useClient();
  const actions = useActions();
  const ops = useArchiveOps();
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(0);
  const hitRef = useRef<HTMLLIElement>(null);

  useEffect(() => {
    let live = true;
    setFailed(false);
    void (async () => {
      const [sessions, projects] = await Promise.all([
        client.call('session.list', { projectId: target.projectId, includeArchived: true }),
        client.call('project.list', { includeArchived: true }),
      ]);
      // A chat with no project archived as a whole is asked for by its folder: its newest chat.
      const session = target.sessionId
        ? sessions.find((x) => x.id === target.sessionId)
        : [...sessions].filter((x) => x.kind !== 'shell').sort((a, b) => b.lastEventAt - a.lastEventAt)[0];
      if (!session) throw new Error('not found');
      let { messages } = await client.call('session.messages', { sessionId: session.id, limit: HISTORY.pageSize });
      let more = messages.length >= HISTORY.pageSize;
      // A search hit further back is paged to, as far as an open chat would be.
      for (let i = 0; live && more && target.messageId && i < SEARCH.revealMaxPages; i++) {
        const oldest = messages[0];
        if (!oldest || messages.some((m) => m.id === target.messageId) || oldest.ts < (target.ts ?? 0)) break;
        const page = await client.call('session.messages', { sessionId: session.id, beforeTs: oldest.ts, beforeId: oldest.id, limit: SEARCH.revealPageSize });
        more = page.messages.length >= SEARCH.revealPageSize;
        messages = [...page.messages, ...messages];
      }
      if (live) setData({ session, project: projects.find((p) => p.id === session.projectId), messages, more });
    })().catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [client, target, tries]);

  const loaded = data !== null;
  useEffect(() => { if (loaded) hitRef.current?.scrollIntoView?.({ block: 'start' }); }, [loaded]);
  const items = useMemo(() => (data ? buildTimeline(data.messages, false).flatMap((i) => (i.kind === 'user' && !i.queued) || i.kind === 'text' || i.kind === 'shell' ? [i] : []) : []), [data]);
  const hit = target.messageId ? items.find((i) => i.id === target.messageId || i.id.startsWith(`${target.messageId}-`))?.id : undefined;

  const earlier = () => {
    const oldest = data?.messages[0];
    if (!data || !oldest) return;
    client.call('session.messages', { sessionId: data.session.id, beforeTs: oldest.ts, beforeId: oldest.id, limit: HISTORY.pageSize }).then(
      (page) => setData((d) => (d ? { ...d, messages: [...page.messages, ...d.messages], more: page.messages.length >= HISTORY.pageSize } : d)),
      () => setFailed(true),
    );
  };
  const restore = async () => {
    if (!data) return;
    setBusy(true);
    const done = await ops.restore([sessionEntry(data.session, data.project)], { open: true });
    if (done.length > 0) actions.closeArchivedChat();
    else setBusy(false);
  };

  const where = data?.project ? (isQuickChat(data.project) ? ALL_CHATS.copy.noProject : projectLabel(data.project)) : '';
  return (
    <Dialog open onOpenChange={(o) => { if (!o) actions.closeArchivedChat(); }} title={data ? sessionLabel(data.session) : failed ? R.failed : R.loading} closeLabel="Close" className="max-w-dialog-wide">
      <div data-testid="archived-chat" className="flex min-h-0 flex-1 flex-col">
        {where ? <p className="px-4 pt-1 type-meta text-muted-foreground">{where}</p> : null}
        <div className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain border-y border-border px-4 py-3" style={{ maxHeight: `${LAYOUT.paletteListVh}vh` }}>
          {failed ? <p role="status" className="py-2 type-ui text-error-foreground">{data ? `${R.failed} ` : null}<Button size="sm" variant="quiet" onClick={() => setTries((n) => n + 1)}>{R.retry}</Button></p> : null}
          {!data && !failed ? <p role="status" className="py-6 type-ui text-muted-foreground">{R.loading}</p> : null}
          {data && items.length === 0 ? <EmptyState compact icon={MessagesSquare} title={R.empty} /> : null}
          {data?.more ? <div className="pb-2 text-center"><Button size="sm" variant="quiet" onClick={earlier}>{R.earlier}</Button></div> : null}
          <ol className="flex flex-col gap-3">
            {items.map((i) => (
              <li key={i.id} ref={i.id === hit ? hitRef : undefined} data-hit={i.id === hit || undefined} className={cn('min-w-0 rounded-md px-3 py-2', i.kind !== 'text' && 'bg-overlay-hover', i.id === hit && 'bg-overlay-selected')}>
                <span className="mb-0.5 block type-caption text-muted-foreground">{i.kind === 'user' ? R.you : i.kind === 'shell' ? R.ran : R.reply}</span>
                {i.kind === 'text' ? <LazyMarkdown text={i.text} />
                  : <p className={cn('whitespace-pre-wrap break-words type-read', i.kind === 'shell' && 'font-mono')}>{i.kind === 'user' ? i.text : i.part.command}</p>}
              </li>
            ))}
          </ol>
        </div>
        <footer className="flex flex-wrap items-center gap-2 px-4 py-3">
          <span className="mr-auto type-meta text-muted-foreground">{R.note}</span>
          <Button size="sm" variant="primary" data-testid="archived-chat-restore" disabled={!data || busy} onClick={() => void restore()}>{ALL_CHATS.copy.restore}</Button>
        </footer>
      </div>
    </Dialog>
  );
}
