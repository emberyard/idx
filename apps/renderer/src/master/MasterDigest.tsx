import type { AttentionReasonId, AttentionStateId } from '#config';
import { MASTER_CHAT, type WorkUpdateKind } from '@idx/protocol/config-master';
import { MessageSquare } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { SlotItem } from '../chat/slot/Slot';
import { guardKeyboard, useArmed } from '../chat/cardFocus';
import type { WorkRow, WorkUpdate } from '../host/rpc';
import { cn } from '../lib/cn';
import { relativeAge } from '../lib/format';
import { useReadingWidth } from '../lib/readingWidth';
import { ChatMark } from '../sidebar/marks';
import { useActions, useClientOr, useIdx } from '../store/context';
import { Button } from '../ui';
import { lookOf } from '../ui/attentionVisual';
import { type DigestGroup, useDigest } from './digestStore';
import { useMasterOn, useWorkRows } from './useMaster';
import { useResync } from '../store/resync';

const D = MASTER_CHAT.digest.copy;

/** An update in the app's one attention vocabulary: only Needs you is amber, Failed is red (the error look), the rest are quiet. */
const lookFor = (k: WorkUpdateKind): { state: AttentionStateId; reason: AttentionReasonId | null } =>
  k === 'needs_you' ? { state: 'needs_you', reason: 'answer' } : k === 'failed' ? { state: 'needs_you', reason: 'error' } : { state: 'quiet', reason: null };

function UpdateButtons({ u, chat, armKey }: { u: WorkUpdate; chat: { projectId: string; id: string } | null; armKey: string }) {
  const actions = useActions();
  const armed = useArmed(armKey);
  const open = guardKeyboard(armed, () => { if (chat) void actions.openChat(chat.projectId, chat.id); });
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {u.kind === 'needs_you' ? <Button type="button" size="sm" variant="secondary" data-digest-action="answer" disabled={!chat} onClick={open}>{D.answer}</Button> : null}
      <Button type="button" size="sm" variant="secondary" data-digest-action="open" disabled={!chat} onClick={open}>{D.openChat}</Button>
    </span>
  );
}

function UpdateLine({ u, row, many, armKey }: { u: WorkUpdate; row: WorkRow | undefined; many: boolean; armKey: string }) {
  const sessionId = u.sessionId ?? row?.owner?.sessionId ?? null;
  const session = useIdx((s) => (sessionId ? s.sessions[sessionId] : undefined));
  const chat = session ? { projectId: session.projectId, id: session.id } : null;
  const look = lookOf(lookFor(u.kind));
  const word = D.kind[u.kind];
  // One line under the title: a finished worker's latest answer (Done, Ready for review) or the error that stopped it (Failed). Needs you adds none.
  const line = u.kind === 'failed' ? session?.lastError ?? null : u.kind === 'review' || u.kind === 'done' ? row?.did ?? null : null;
  return (
    <li data-digest-update={u.kind} data-attention={look.glyph} className={cn('flex items-start gap-2', many ? 'py-1.5' : '')}>
      <span className="mt-0.5"><ChatMark kind={look.glyph} label={word} /></span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-baseline gap-2">
          {many ? <span data-digest-kind className={cn('shrink-0 text-sm', look.text ?? 'text-muted-foreground')}>{word}</span> : null}
          <span data-digest-title className={cn('min-w-0 truncate text-sm', many ? 'text-foreground' : cn('font-medium', look.text ?? 'text-foreground-strong'))}>{many ? u.title : `${u.title} · ${word.toLowerCase()}`}</span>
        </span>
        {line ? <span data-digest-line className="truncate text-xs text-muted-foreground">{line}</span> : null}
      </span>
      <UpdateButtons u={u} chat={chat} armKey={armKey} />
    </li>
  );
}

function DigestCard({ group, rows, now }: { group: DigestGroup; rows: readonly WorkRow[]; now: number }) {
  const many = group.updates.length > 1;
  const rowOf = (u: WorkUpdate): WorkRow | undefined => rows.find((r) => r.id === u.itemId);
  const loud = group.updates.some((u) => u.kind === 'needs_you');
  return (
    <section data-master-digest-card data-updates={group.updates.length} aria-label={D.cardLabel}
      className={cn('flex min-w-0 flex-col gap-1 rounded-lg border bg-muted px-3 py-2', loud ? 'border-attn' : 'border-border')}>
      {many ? (
        <header className="flex items-center gap-2 text-sm font-medium text-foreground-strong">
          <MessageSquare aria-hidden className="size-icon-sm text-muted-foreground" />
          <span data-digest-count>{D.count(group.updates.length)}</span>
          <span className="ms-auto text-xs font-normal text-muted-foreground">{now - group.to < 60_000 ? D.justNow : relativeAge(now - group.to)}</span>
        </header>
      ) : null}
      <ul className={cn('flex flex-col', many && 'divide-y divide-border')}>
        {group.updates.map((u) => <UpdateLine key={u.id} u={u} row={rowOf(u)} many={many} armKey={group.id} />)}
      </ul>
    </section>
  );
}

/**
 * ticket 1587 slice 6 (what reaches you): the worker events a master chat shows, as ONE digest card per burst, from `work.updates({ since })`:
 * Needs you (amber, Answer / Open chat), Failed, Ready for review, Done. Interim states (running, waiting, retrying) never appear here; they only
 * change the row in the Work column. Display only: it sends no message and wakes no model, never takes the keyboard (no autofocus; a key press on
 * a button counts only after `APPROVALS.armMs`, `chat/cardFocus.ts`), and `since` is remembered per master chat so a restart does not replay.
 */
export function MasterDigest({ sessionId, projectId }: { sessionId: string; projectId: string }) {
  const on = useMasterOn();
  const client = useClientOr();
  const groups = useDigest((s) => s.groups[sessionId]);
  const reading = useReadingWidth();
  const rowsRead = useWorkRows(projectId, on);
  const rows = useMemo(() => (Array.isArray(rowsRead) ? rowsRead : []), [rowsRead]);
  const sync = useResync('master-digest');
  useEffect(() => {
    if (!client || !on) return undefined;
    let alive = true;
    const read = (): void => {
      const since = useDigest.getState().sinceOf(sessionId, Date.now());
      void client.call('work.updates', { since, projectId }).then((r) => {
        if (alive) useDigest.getState().add(sessionId, r.groups.flatMap((g) => g.updates));
      }, () => { /* a missed read is read again on the next change */ });
    };
    read();
    const off = client.on('work.changed', read);
    return () => { alive = false; off(); };
  }, [client, on, sessionId, projectId, sync]);
  if (!on || !groups || groups.length === 0) return null;
  const now = Date.now();
  return (
    <SlotItem rank="quiet" line={CALM_SCREEN.slot.updates}>
    <div data-master-digest className={cn('mx-auto flex w-full shrink-0 flex-col gap-2 px-gutter pb-2', reading)}>
      {groups.map((g) => <DigestCard key={g.id} group={g} rows={rows} now={now} />)}
    </div>
    </SlotItem>
  );
}

