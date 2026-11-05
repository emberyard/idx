import { LAYOUT, RECALL, recallWords } from '#config';
import { Copy, ExternalLink, Quote } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { RecallRead } from '../host/rpc';
import { cn } from '../lib/cn';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { isListedSession, selectActiveSessionId, sessionLabel } from '../store/selectors';
import { Button, Dialog, DropdownMenu, type MenuEntry, toast } from '../ui';
import { Marked } from '../ui/Listbox';
import { closePastChat, folderName, quoteExcerpt, sourceLine, usePastChat, wordMarks } from './pastChat';

const OUTSIDE_OPENABLE = new Set(['claude', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'antigravity']);

/**
 * ticket 920: the read-only reader of a past chat (from ⌘K). Shows the messages around the hit with the words that found it marked; a message can
 * be picked as the excerpt to copy or to quote into another chat's message box (a draft: nothing is sent). "Open the chat" goes to the chat
 * here that holds it, or offers it as a chat here when its folder is a project. Nothing in the chat's files is ever changed.
 */
export function PastChatViewer() {
  const C = RECALL.copy;
  const open = usePastChat((s) => s.open);
  const client = useClient();
  const actions = useActions();
  const store = useIdxStore();
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const [data, setData] = useState<RecallRead | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'gone' | 'error'>('loading');
  const [span, setSpan] = useState<{ before: number; after: number }>({ before: RECALL.read.viewerAround, after: RECALL.read.viewerAround });
  const [picked, setPicked] = useState<number | null>(null);
  const hitRef = useRef<HTMLButtonElement | null>(null);
  const scrolled = useRef<string | null>(null);

  useEffect(() => { setSpan({ before: RECALL.read.viewerAround, after: RECALL.read.viewerAround }); setPicked(null); scrolled.current = null; }, [open?.id, open?.seq]);
  useEffect(() => {
    if (!open) { setData(null); return; }
    let live = true;
    setState((s) => (data && data.id === open.id ? s : 'loading'));
    client.call('recall.read', { id: open.id, seq: open.seq, before: span.before, after: span.after }).then(
      (r) => { if (live) { setData(r); setState('ready'); } },
      (err: unknown) => { if (live) { setData(null); setState(/not found|no such|404/i.test(String(err)) ? 'gone' : 'error'); } },
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `data` is read only to keep the old view while widening.
  }, [client, open, span]);
  useEffect(() => {
    if (state !== 'ready' || !open || data?.id !== open.id || !data.messages.some((m) => m.seq === open.seq) || scrolled.current === `${open.id}:${open.seq}`) return;
    scrolled.current = `${open.id}:${open.seq}`;
    // After the messages are laid out: the hit is in view and has focus (Enter picks nothing new; Tab reaches the actions).
    requestAnimationFrame(() => { hitRef.current?.focus({ preventScroll: true }); hitRef.current?.scrollIntoView?.({ block: 'start' }); });
  }, [state, open, data]);

  const words = useMemo(() => recallWords(open?.query ?? ''), [open?.query]);
  const seq = picked ?? open?.seq ?? 0;
  const chosen = data?.messages.find((m) => m.seq === seq) ?? data?.messages.find((m) => m.seq === open?.seq);
  const source = data ? sourceLine(data.cli, data.folder, data.updatedAt) : '';
  const excerpt = chosen && data ? quoteExcerpt(chosen.text.slice(0, RECALL.read.maxChars), source, data.title) : '';

  // Chats to quote into: the one in front first, then the newest others (never more than a short menu).
  const targets = useMemo(() => {
    const st = store.getState();
    const front = selectActiveSessionId(st);
    const listed = Object.values(sessions).filter((x) => isListedSession(x, projects, st.pendingArchive) && x.kind !== 'shell');
    listed.sort((a, b) => Number(b.id === front) - Number(a.id === front) || b.lastEventAt - a.lastEventAt);
    return listed.slice(0, RECALL.read.around + 2);
  }, [sessions, projects, store]);
  const quoteInto = (sessionId: string, projectId: string, title: string) => {
    if (!excerpt) return;
    // A draft only: the excerpt lands in that chat's message box (before anything typed there); the person sends it, or not.
    store.setState((s) => ({ composerPut: { key: sessionId, text: excerpt, nonce: (s.composerPut?.nonce ?? 0) + 1 }, composerFocus: s.composerFocus + 1 }));
    closePastChat();
    void actions.openChat(projectId, sessionId);
    toast({ title: RECALL.copy.quoted(title) });
  };
  const inFront = selectActiveSessionId(store.getState());
  const entries: MenuEntry[] = targets.map((x) => ({ kind: 'item', id: x.id, label: sessionLabel(x), description: projects[x.projectId]?.name ?? '', ...(x.id === inFront ? { tag: C.inFront } : {}), onSelect: () => quoteInto(x.id, x.projectId, sessionLabel(x)) }));

  const openHere = data?.heldBy
    ? () => { closePastChat(); void actions.openChat(data.heldBy!.projectId, data.heldBy!.sessionId); }
    : data?.projectId && OUTSIDE_OPENABLE.has(data.cli) && data.cli !== 'codex'
      ? () => { closePastChat(); actions.openImport(data.projectId!, { cli: data.cli as 'claude', nativeId: data.nativeId }); }
      : null;
  const first = data?.messages[0]?.seq ?? 0;
  const last = data?.messages.at(-1)?.seq ?? 0;
  return (
    <Dialog open={open !== null} onOpenChange={(o) => { if (!o) closePastChat(); }} title={data?.title ?? C.viewerTitle} closeLabel="Close" className="max-w-dialog-wide">
      <div data-testid="past-chat" className="flex min-h-0 flex-1 flex-col">
        {data ? (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 pt-1 text-sm text-muted-foreground">
            <span className="rounded-sm border border-border px-1.5 text-xs font-medium text-foreground">{source.split(' · ')[0]}</span>
            {data.folder ? <span title={data.folder} className="min-w-0 truncate">{folderName(data.folder)}</span> : null}
            <span aria-hidden>·</span>
            <span>{sourceLine(data.cli, '', data.updatedAt).split(' · ').slice(1).join(' · ')}</span>
            {data.agent ? <span className="rounded-sm bg-muted px-1.5 text-xs">{C.agentTag}</span> : null}
            <span className="ml-auto text-xs">{C.viewerReadOnly}</span>
          </p>
        ) : null}
        <div className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain border-y border-border px-4 py-3" style={{ maxHeight: `${LAYOUT.paletteListVh}vh` }}>
          {state === 'loading' && !data ? <p className="py-6 text-center text-sm text-muted-foreground">{C.viewerLoading}</p> : null}
          {state === 'gone' ? <p className="py-6 text-center text-sm text-muted-foreground">{C.viewerGone}</p> : null}
          {state === 'error' ? <p className="py-6 text-center text-sm text-error-foreground">{C.viewerError}</p> : null}
          {data && first > 0 ? (
            <div className="pb-2 text-center"><Button size="xs" variant="ghost-muted" onClick={() => setSpan((s) => ({ ...s, before: Math.min(s.before + RECALL.read.viewerAround, RECALL.read.maxMessages) }))}>{C.viewerEarlier}</Button></div>
          ) : null}
          <ol className="flex flex-col gap-2" onKeyDown={(e) => {
            if (!data || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
            const list = data.messages;
            const at = list.findIndex((m) => m.seq === seq);
            const next = list[Math.max(0, Math.min(list.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))];
            if (!next) return;
            e.preventDefault();
            setPicked(next.seq);
            (e.currentTarget.querySelector(`[data-seq="${next.seq}"]`) as HTMLElement | null)?.focus();
          }}>
            {data?.messages.map((m) => {
              const hit = m.seq === open?.seq;
              const on = m.seq === seq;
              return (
                <li key={m.seq}>
                  <button type="button" data-seq={m.seq} ref={hit ? hitRef : undefined} aria-pressed={on} data-hit={hit || undefined} onClick={() => setPicked(m.seq)}
                    className={cn('w-full rounded-md border-l-2 py-2 pl-3 pr-3 text-left transition-quick focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      on ? 'border-l-foreground bg-hover' : 'border-l-transparent hover:bg-hover')}>
                    <span className="mb-0.5 block text-xs font-medium text-muted-foreground">{m.role === 'user' ? C.you : C.reply}</span>
                    {/* The picked message shows whole, with the remembered words marked; the others stay short until picked. */}
                    <span className={cn('block whitespace-pre-wrap break-words text-sm leading-relaxed', !on && 'line-clamp-(--past-chat-clamp)')} style={on ? undefined : ({ '--past-chat-clamp': RECALL.read.clampLines } as React.CSSProperties)}>
                      {on ? <Marked text={m.text} marks={wordMarks(m.text, words, RECALL.read.marksPerWord)} /> : m.text}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          {data && last < data.total - 1 ? (
            <div className="pt-2 text-center"><Button size="xs" variant="ghost-muted" onClick={() => setSpan((s) => ({ ...s, after: Math.min(s.after + RECALL.read.viewerAround, RECALL.read.maxMessages) }))}>{C.viewerLater}</Button></div>
          ) : null}
        </div>
        <footer className="flex flex-wrap items-center gap-2 px-4 py-3">
          <span className="mr-auto text-xs text-muted-foreground tabular-nums">{data ? C.viewerPosition(seq + 1, data.total) : ''}</span>
          <Button size="sm" variant="ghost" disabled={!excerpt} onClick={() => { void navigator.clipboard?.writeText(excerpt).then(() => toast({ title: C.copied }), () => undefined); }}><Copy aria-hidden />{C.copyExcerpt}</Button>
          <DropdownMenu label={C.quoteInto} search={{ label: C.quoteSearch, placeholder: C.quoteSearch, empty: C.quoteNone }} entries={entries.length ? entries : [{ kind: 'item', id: 'none', label: C.noTarget, disabled: true, onSelect: () => undefined }]} align="end" side="top" openOn="first"
            trigger={(p) => <Button {...p} size="sm" variant="outline" disabled={!excerpt} title={C.quoteIntoHelp}><Quote aria-hidden />{C.quoteInto}</Button>} />
          {openHere ? <Button size="sm" onClick={openHere}><ExternalLink aria-hidden />{C.openHere}</Button> : null}
        </footer>
      </div>
    </Dialog>
  );
}
