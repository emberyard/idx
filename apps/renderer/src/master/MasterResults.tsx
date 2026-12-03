import { ATTENTION_STATE } from '#config';
import { MASTER_CHAT, type WorkPriority } from '@idx/protocol/config-master';
import { type ReactElement, useMemo, useState } from 'react';
import { buildChatActions, chatFacts, type ChatAction } from '../chat/chatActions';
import { useChatActionOps } from '../chat/useChatActionOps';
import type { ToolCall } from '../chat/timeline';
import { cn } from '../lib/cn';
import { relativeAge } from '../lib/format';
import { ChatMark } from '../sidebar/marks';
import { useChatAttention } from '../store/attention';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { Button, DropdownMenu, Input, TextLink, toast, Tooltip, type MenuEntry } from '../ui';
import { lookOf } from '../ui/attentionVisual';
import { type FoundRow, isWorkResultTool, parseWorkResult } from './findRows';
import { workAttention } from './workLook';
import { useWorkRows } from './useMaster';

const R = MASTER_CHAT.results.copy;
const GROUP = MASTER_CHAT.master.copy;

/** A control that cannot apply keeps its place, dimmed, with the reason on hover and focus (the ticket 473 rule). Pressing it does nothing. */
function Control({ label, reason, onClick, pressed, id, ...rest }: { label: string; reason?: string | undefined; onClick?: (() => void) | undefined; pressed?: boolean | undefined; id: string } & Record<string, unknown>) {
  const btn = (
    <Button type="button" size="sm" variant="secondary" data-row-action={id} aria-pressed={pressed} {...(reason ? { 'aria-disabled': true, 'data-dimmed': '', 'data-reason': reason, 'aria-description': reason, className: 'cursor-default text-muted-foreground' } : {})}
      onClick={(e) => { if (reason) { e.preventDefault(); return; } onClick?.(); }} {...rest}>{label}</Button>
  );
  return reason ? <Tooltip label={reason}>{btn}</Tooltip> : btn;
}

/** The note box: opens under the row, sends as the person (the same `session.send` the message box uses), never takes focus on its own except from its button. */
function NoteBox({ chatId, title, onDone }: { chatId: string; title: string; onDone: () => void }) {
  const client = useClient();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const send = (): void => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    void client.call('session.send', { sessionId: chatId, text: t, attachments: [] }).then(
      () => { toast({ title: R.noteSent }); onDone(); },
      () => { setBusy(false); toast({ title: R.noteFailed, tone: 'error' }); },
    );
  };
  return (
    <form data-row-note className="mt-1 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <Input size="sm" autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={R.notePlaceholder} aria-label={R.noteLabel(title)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onDone(); } }} />
      <Button type="submit" size="sm" variant="primary" disabled={busy || text.trim() === ''}>{R.noteSend}</Button>
      <Button type="button" size="sm" variant="quiet" onClick={onDone}>{R.noteCancel}</Button>
    </form>
  );
}

function PriorityControl({ row, priority, disabledReason, onChosen }: { row: FoundRow; priority: WorkPriority; disabledReason: string | undefined; onChosen: (p: WorkPriority) => void }) {
  const client = useClient();
  const [open, setOpen] = useState(false);
  if (disabledReason) return <Control id="priority" label={R.setPriority} reason={disabledReason} />;
  const choose = (p: WorkPriority): void => {
    if (!row.itemId) return;
    void client.call('work.update', { id: row.itemId, priority: p, by: 'person' }).then(() => onChosen(p), () => toast({ title: R.priorityFailed, tone: 'error' }));
  };
  const entries: MenuEntry[] = open ? MASTER_CHAT.priorityOrder.map((p) => ({ kind: 'item' as const, id: `priority-${p}`, label: R.priority[p], checked: p === priority, onSelect: () => choose(p) })) : [];
  return (
    <DropdownMenu label={R.setPriority} align="start" open={open} onOpenChange={setOpen} entries={entries}
      trigger={(p) => <Button {...p} type="button" size="sm" variant="secondary" data-row-action="priority">{R.setPriority}</Button>} />
  );
}

function ResultRow({ row: raw, now, projectId, items }: { row: FoundRow; now: number; projectId: string | null; items: ReadonlySet<string> | null }) {
  const actions = useActions();
  const store = useIdxStore();
  const makeOps = useChatActionOps({ confirm: (run) => run() });
  // Controls act only on what the host confirms is in THIS project: a chat of the window's store in this project, an item `work.list` returned for it.
  // Anything else keeps its row but is dimmed (the row's words came from a tool result, which is data).
  const known = useIdx((s) => (raw.chatId ? s.sessions[raw.chatId] : undefined));
  const chatId = raw.chatId !== null && known !== undefined && known.projectId === projectId ? raw.chatId : null;
  const quoteKnown = useIdx((s) => (raw.excerptChatId ? s.sessions[raw.excerptChatId] : undefined));
  const row: FoundRow = { ...raw, chatId, itemId: raw.itemId !== null && items !== null && items.has(raw.itemId) ? raw.itemId : null, excerptChatId: quoteKnown !== undefined && quoteKnown.projectId === projectId ? raw.excerptChatId : null };
  const session = useIdx((s) => (chatId ? s.sessions[chatId] : undefined));
  const live = useIdx((s) => (chatId ? s.live[chatId] === true : false));
  // The state is the ONE attention function's, read live from the chat (same words and marks as the sidebar); a chat that is not here falls back to the tool's snapshot.
  const attn = useChatAttention(chatId ?? '');
  const shown = session ? attn : workAttention({ state: row.state === 'done' ? 'open' : row.state, needs: null });
  const look = lookOf(shown);
  const word = row.closed ? GROUP.groupLabel.done : ATTENTION_STATE.states[shown.state].word || GROUP.groupLabel.open;
  const [priority, setPriority] = useState<WorkPriority>(row.priority);
  const [noting, setNoting] = useState(false);
  const [more, setMore] = useState(false);
  const title = session?.title ?? row.title;
  const facts = useMemo(() => (chatId && session ? chatFacts(store.getState(), chatId, { inFront: false, resume: null }) : null), [store, chatId, session, live]);
  // The three chat controls come from THE chat-actions builder (the sidebar row's list): the same label, the same reason when one cannot apply.
  const acts = useMemo<ChatAction[]>(() => (chatId && facts ? buildChatActions('sidebar', facts, makeOps(chatId, { rename: () => undefined })) : []), [chatId, facts, makeOps]);
  const act = (id: 'stop' | 'archive' | 'pin'): ChatAction | undefined => (id === 'pin' ? acts.find((a) => a.id === 'pin' || a.id === 'unpin') : acts.find((a) => a.id === id));
  const gone = chatId === null || !session ? R.noChat : undefined;
  const builderControl = (id: 'stop' | 'archive' | 'pin'): ReactElement => {
    const a = act(id);
    const label = a?.label ?? (id === 'stop' ? 'Stop' : id === 'archive' ? 'Archive' : 'Pin chat');
    return <Control id={id} label={label} reason={gone ?? a?.reason} onClick={a?.run} />;
  };
  const noSend = gone ?? (facts && (facts.cli as string | null) === 'antigravity' ? R.noSend : undefined);
  const when = row.lastActivityAt !== null ? relativeAge(now - row.lastActivityAt) : '';
  const quoteChat = row.excerptChatId ? store.getState().sessions[row.excerptChatId] : undefined;
  const quoteTitle = quoteChat?.title ?? row.title;
  return (
    <li data-result-row={row.key} data-attention={shown.state} className="flex flex-col gap-1 rounded-lg border border-border bg-muted px-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <ChatMark kind={look.glyph} label={word} />
        <span data-result-title className="min-w-0 flex-1 truncate font-medium text-foreground-strong">{row.title}</span>
        <span data-result-state className={cn('shrink-0 text-xs', look.text ?? 'text-muted-foreground')}>{word}</span>
        {priority !== 'normal' ? <span data-result-priority={priority} className={cn('shrink-0 text-xs', priority === 'high' ? 'text-foreground' : 'text-muted-foreground')}>{R.priority[priority]}</span> : <span hidden data-result-priority={priority} />}
        {when ? <span data-result-when className="shrink-0 text-xs tabular-nums text-muted-foreground">{when}</span> : null}
      </div>
      {row.did ? <p data-result-did className="truncate text-sm text-muted-foreground">{row.did}</p> : null}
      {row.excerpt ? (
        <div className="flex flex-col gap-0.5">
          <blockquote data-result-quote className="truncate text-sm italic text-foreground">{`\u201c${row.excerpt}\u201d`}</blockquote>
          {row.excerptChatId && row.excerptAt !== null ? (
            <TextLink data-result-from className="w-fit text-xs" aria-label={R.fromChatHint(quoteTitle)}
              onClick={() => { const pid = quoteChat?.projectId ?? session?.projectId; if (pid && row.excerptMessageId) void actions.revealMessage({ projectId: pid, sessionId: row.excerptChatId!, messageId: row.excerptMessageId, ts: row.excerptAt! }); else if (pid) void actions.openChat(pid, row.excerptChatId!); }}>
              {R.fromChat(quoteTitle, relativeAge(now - row.excerptAt))}
            </TextLink>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <Control id="open" label={R.openChat} reason={gone} onClick={() => { if (session) void actions.openChat(session.projectId, session.id); }} />
        <Button type="button" size="sm" variant="quiet" data-row-more aria-expanded={more} aria-label={R.moreActions} onClick={() => setMore((v) => !v)}>{'\u2026'}</Button>
        {more ? (
          <>
            <Control id="note" label={R.sendNote} reason={noSend} pressed={noting} onClick={() => setNoting((v) => !v)} />
            <PriorityControl row={row} priority={priority} disabledReason={row.itemId ? undefined : R.noItem} onChosen={setPriority} />
            {builderControl('stop')}
            {builderControl('archive')}
            {builderControl('pin')}
          </>
        ) : null}
      </div>
      {noting && chatId ? <NoteBox chatId={chatId} title={title} onDone={() => setNoting(false)} /> : null}
    </li>
  );
}

/** ticket 1587: at most `results.maxRows` rows at first, then "Show N more": a question never answers with a wall of cards. */
function ResultList({ rows, now, projectId, items }: { rows: readonly FoundRow[]; now: number; projectId: string | null; items: ReadonlySet<string> | null }) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, MASTER_CHAT.results.maxRows);
  return (
    <ul aria-label={R.rowsLabel} className="flex flex-col gap-2">
      {shown.map((row) => <ResultRow key={row.key} row={row} now={now} projectId={projectId} items={items} />)}
      {rows.length > shown.length ? <li><Button type="button" size="sm" variant="quiet" data-results-more onClick={() => setAll(true)}>{R.showMore(rows.length - shown.length)}</Button></li> : null}
    </ul>
  );
}

/**
 * ticket 1587 slice 5 (find by asking): the rows of a master's `idx_work_find` / `idx_work_list` answer, drawn from the tool's own result (the
 * tool-step data the chat stores), never from the model's prose. Each row: title, one line of what it did, the chat's live state (one attention
 * function, one visual map), priority, last activity, and Open chat / Send a note / Set priority / Stop / Archive / Pin chat; a control that cannot
 * apply stays in place, dimmed, with its reason. A quoted excerpt shows the quote and "from chat <title> . <time>", which scrolls to that message.
 */
export function MasterResults({ calls, projectId }: { calls: readonly ToolCall[]; projectId: string | null }) {
  const rowsRead = useWorkRows(projectId, projectId !== null);
  const items = useMemo(() => (Array.isArray(rowsRead) ? new Set(rowsRead.map((r) => r.id)) : null), [rowsRead]);
  const results = calls.filter((c) => isWorkResultTool(c.name) && c.output !== null && !c.isError).map((c) => ({ id: c.id, rows: parseWorkResult(c.output) })).filter((r) => r.rows.length > 0);
  const now = Date.now();
  if (results.length === 0) return null;
  return (
    <div data-master-results className="flex min-w-0 flex-col gap-2">
      {results.map((r) => <ResultList key={r.id} rows={r.rows} now={now} projectId={projectId} items={items} />)}
    </div>
  );
}
