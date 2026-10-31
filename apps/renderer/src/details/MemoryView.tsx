import { CHAT_FORK, CHAT_MEMORY, CLI_MARK } from '#config';
import { ExternalLink, Pencil, Pin, PinOff, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { ContextEntry, ContextRecord, ForkLinks } from '../host/rpc';
import { relativeAge } from '../lib/format';
import { errorMessage } from '../lib/useAsync';
import { useActions, useClient, useIdxStore } from '../store/context';
import { Button, IconButton, Segmented, toast } from '../ui';

type Scope = 'chat' | 'project';

/** ticket 460 A3: the chat this one was forked from and the chats forked from it, each one click away (both ways). */
function ForkLinksRow({ sessionId, projectId, nonce }: { sessionId: string; projectId: string; nonce: number }) {
  const client = useClient();
  const actions = useActions();
  const store = useIdxStore();
  const [links, setLinks] = useState<ForkLinks | null>(null);
  useEffect(() => {
    let live = true;
    client.call('context.forks', { chatId: sessionId }).then((r) => { if (live) setLinks(r); }, () => { if (live) setLinks(null); });
    return () => { live = false; };
  }, [client, sessionId, nonce]);
  if (!links || (!links.parent && links.children.length === 0)) return null;
  const cli = (k: string): string => CLI_MARK.names[k as keyof typeof CLI_MARK.names] ?? k;
  const open = (sid: string) => void actions.openChat(store.getState().sessions[sid]?.projectId ?? projectId, sid);
  const peers = [...(links.parent ? [{ ...links.parent, label: CHAT_FORK.copy.linkParent(links.parent.title, cli(links.parent.kind)), dir: 'parent' }] : []),
    ...links.children.map((c) => ({ ...c, label: CHAT_FORK.copy.linkChild(c.title, cli(c.kind)), dir: 'child' }))];
  return (
    <ul data-fork-links className="flex flex-col gap-0.5">
      {peers.map((x) => (
        <li key={`${x.dir}:${x.sessionId}`}>
          <button type="button" data-fork-link={x.dir} data-fork-peer={x.sessionId} onClick={() => open(x.sessionId)}
            className="min-w-0 truncate text-left text-xs text-foreground underline decoration-muted-foreground/50 hover:decoration-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" title={x.label}>{x.label}</button>
        </li>
      ))}
    </ul>
  );
}

/** Where a line came from, in words (never a guess: the source kind and the role of its message). */
export function sourceLabel(e: ContextEntry): string {
  const s = CHAT_MEMORY.copy.source;
  if (e.origin === 'user' && e.source.kind === 'user') return s.typed!;
  switch (e.source.kind) {
    case 'message': return e.source.role === 'user' ? s.user! : e.source.role === 'assistant' ? s.reply! : s.message!;
    case 'tool': return s.tool!;
    case 'permission': return s.permission!;
    case 'label': return s.label!;
    default: return s.typed!;
  }
}

/** The small facts after the text: a file's +/−, a command's outcome, an open item's status, the chat's state. */
function detailLine(e: ContextEntry): string | null {
  const d = e.detail;
  if (!d) return null;
  if (e.kind === 'file' && d.add !== undefined) return `+${d.add} −${d.del ?? 0}`;
  if (e.kind === 'command' && d.outcome) return d.outcome === 'ok' ? CHAT_MEMORY.copy.commandOk : d.outcome === 'failed' ? CHAT_MEMORY.copy.commandFailed : CHAT_MEMORY.copy.commandNoResult;
  if (e.kind === 'open' && d.status && ['pending', 'in_progress', 'blocked'].includes(d.status)) return CHAT_MEMORY.copy.openTask(d.status);
  if (e.kind === 'state' && d.status) return d.status;
  return null;
}

function Line({ e, chatTitle, onChanged }: { e: ContextEntry; chatTitle?: string | undefined; onChanged: () => void }) {
  const client = useClient();
  const actions = useActions();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(e.text);
  const call = async (f: () => Promise<unknown>) => {
    try { await f(); onChanged(); } catch (err) { toast({ title: CHAT_MEMORY.copy.saveFailed, description: errorMessage(err), tone: 'error' }); }
  };
  const save = () => {
    const text = draft.trim();
    setEditing(false);
    if (text && text !== e.text) void call(() => client.call('context.update', { entryId: e.id, text }));
  };
  const detail = detailLine(e);
  const mark = e.origin === 'edited' ? CHAT_MEMORY.copy.edited : e.origin === 'user' ? CHAT_MEMORY.copy.added : null;
  return (
    <li data-memory-entry={e.id} data-kind={e.kind} data-origin={e.origin} data-pinned={e.pinned || undefined} className="group flex items-start gap-2 py-1.5">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {editing ? (
          <textarea aria-label={CHAT_MEMORY.copy.edit} autoFocus value={draft} rows={3} maxLength={CHAT_MEMORY.appendMaxChars}
            onChange={(ev) => setDraft(ev.target.value)}
            onKeyDown={(ev) => { if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); save(); } else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); setEditing(false); setDraft(e.text); } }}
            className="w-full rounded-lg border border-field-border bg-background px-2 py-1 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        ) : (
          <span data-memory-text className="min-w-0 whitespace-pre-wrap break-words text-sm text-foreground/90">{e.text}</span>
        )}
        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-2xs text-subtle-foreground">
          {detail ? <span>{detail}</span> : null}
          <span data-memory-source={e.source.kind}>{sourceLabel(e)}</span>
          <span title={new Date(e.source.ts).toLocaleString()}>{relativeAge(Date.now() - e.source.ts)}</span>
          {chatTitle ? <span className="min-w-0 truncate" title={chatTitle}>{CHAT_MEMORY.copy.fromChat(chatTitle)}</span> : null}
          {mark ? <span data-memory-mark className="text-muted-foreground">{mark}</span> : null}
        </span>
        {editing ? (
          <span className="flex gap-1 pt-1">
            <Button size="xs" onClick={save}>{CHAT_MEMORY.copy.save}</Button>
            <Button size="xs" variant="ghost-muted" onClick={() => { setEditing(false); setDraft(e.text); }}>{CHAT_MEMORY.copy.cancel}</Button>
          </span>
        ) : null}
      </div>
      {!editing ? (
        <span className="flex shrink-0 items-center">
          {e.source.messageId ? (
            <IconButton label={CHAT_MEMORY.copy.showSource} size="xs" variant="ghost-muted" data-memory-goto
              onClick={() => void actions.revealMessage({ projectId: e.projectId, sessionId: e.sessionId, messageId: e.source.messageId!, ts: e.source.ts })}><ExternalLink /></IconButton>
          ) : null}
          <IconButton label={e.pinned ? CHAT_MEMORY.copy.unpin : CHAT_MEMORY.copy.pin} size="xs" variant="ghost-muted" aria-pressed={e.pinned} data-memory-pin
            onClick={() => void call(() => client.call('context.update', { entryId: e.id, pinned: !e.pinned }))}>{e.pinned ? <PinOff /> : <Pin />}</IconButton>
          <IconButton label={CHAT_MEMORY.copy.edit} size="xs" variant="ghost-muted" data-memory-edit onClick={() => { setDraft(e.text); setEditing(true); }}><Pencil /></IconButton>
          <IconButton label={CHAT_MEMORY.copy.remove} size="xs" variant="ghost-muted" data-memory-delete
            onClick={() => void call(async () => { await client.call('context.remove', { entryId: e.id }); toast({ title: CHAT_MEMORY.copy.removed }); })}><Trash2 /></IconButton>
        </span>
      ) : null}
    </li>
  );
}

/**
 * ticket 460 A2: Details ▸ the memory record view. The chat's memory record (or the project roll-up), grouped by kind, each line with its
 * source and a link to it. Pin, edit (marked "edited by you") or delete any line. Read when opened and again on `context.changed`.
 */
export function MemoryView({ sessionId, projectId }: { sessionId: string; projectId: string }) {
  const client = useClient();
  const [scope, setScope] = useState<Scope>('chat');
  const [data, setData] = useState<ContextRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    setError(null);
    client.call('context.read', scope === 'chat' ? { chatId: sessionId } : { projectId }).then(
      (r) => { if (live) setData(r); },
      (e) => { if (live) setError(`${CHAT_MEMORY.copy.failed} ${errorMessage(e)}`.trim()); },
    );
    return () => { live = false; };
  }, [client, sessionId, projectId, scope, nonce]);
  useEffect(() => client.on('context.changed', (p) => {
    if (p.sessionId === sessionId || (scope === 'project' && p.projectId === projectId)) reload();
  }), [client, sessionId, projectId, scope, reload]);
  const refresh = () => { void client.call('context.refresh', { chatId: sessionId }).then(() => reload(), () => reload()); };
  const shown = data && data.scope === scope ? data : null;
  const titles = new Map((shown?.chats ?? []).map((c) => [c.sessionId, c.title]));
  return (
    <div data-testid="memory-view" data-scope={scope} className="flex flex-col gap-3 p-3">
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">{CHAT_MEMORY.copy.tip}</p>
        <IconButton label={CHAT_MEMORY.copy.refresh} size="xs" variant="ghost-muted" data-memory-refresh onClick={refresh}><RefreshCw /></IconButton>
      </div>
      <ForkLinksRow sessionId={sessionId} projectId={projectId} nonce={nonce} />
      <Segmented<Scope> label={CHAT_MEMORY.copy.title} value={scope} onValueChange={setScope}
        options={[{ value: 'chat', label: CHAT_MEMORY.copy.scopeChat }, { value: 'project', label: CHAT_MEMORY.copy.scopeProject }]} />
      {error ? <p role="alert" className="text-xs text-warning-foreground">{error}</p> : null}
      {!error && !shown ? <p role="status" className="text-xs text-muted-foreground">{CHAT_MEMORY.copy.loading}</p> : null}
      {shown && shown.entries.length === 0 ? <p data-testid="memory-empty" className="text-xs text-muted-foreground">{scope === 'chat' ? CHAT_MEMORY.copy.empty : CHAT_MEMORY.copy.emptyProject}</p> : null}
      {shown ? CHAT_MEMORY.kinds.map((k) => {
        const list = shown.entries.filter((e) => e.kind === k);
        if (list.length === 0) return null;
        return (
          <section key={k} data-memory-group={k} aria-label={CHAT_MEMORY.copy.kinds[k]} className="flex flex-col">
            <h3 className="flex items-baseline justify-between gap-2 text-xs font-medium text-foreground">
              <span>{CHAT_MEMORY.copy.kinds[k]}</span>
              <span className="shrink-0 font-normal text-muted-foreground">{list.length}</span>
            </h3>
            <ul className="flex flex-col divide-y divide-border">
              {list.map((e) => <Line key={e.id} e={e} chatTitle={scope === 'project' ? titles.get(e.sessionId) : undefined} onChanged={reload} />)}
            </ul>
          </section>
        );
      }) : null}
    </div>
  );
}
