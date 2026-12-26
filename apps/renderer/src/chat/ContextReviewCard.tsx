import { errorMessage } from '../lib/useAsync';
import { CHAT_MEMORY, CONTEXT_CHANGES, CONTEXT_REVIEW } from '#config';
import type { ContextReviewFlag, ContextSnapshot } from '@idx/protocol/schemas';
import { useEffect, useState } from 'react';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { SlotItem } from './slot/Slot';
import { toast } from '../ui/Toast';
import { Button, Textarea } from '../ui';
import { useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';

/**
 * Ticket 757 slice 2. A card above Send when a new compaction summary or a fork pack is about to be used.
 * ticket 818: information only. It never blocks sending. Approve and Dismiss only close the card, for good (ticket 1936). Edit writes a note (compaction,
 * kept in the chat's memory record) or back into the box (fork).
 * In Bypass mode it is approved without asking and shows one quiet line.
 */

const flagLine = (f: ContextReviewFlag): string => {
  if (f.kind === 'newer-note') return CONTEXT_REVIEW.newerNote(f.detail);
  return CONTEXT_REVIEW.decisionAfter;
};

/** ticket 1936: which compaction summaries were closed, kept across reloads (the summary is carried into every later snapshot). */
const SEEN_KEY = 'idx.contextReview.seen';
const SEEN_MAX = 200;
function digest(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `${s.length}.${h.toString(36)}`;
}
function seenCards(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
}
function keepSeen(key: string): void {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify([...seenCards().filter((k) => k !== key), key].slice(-SEEN_MAX))); } catch { /* closed for this window only */ }
}

const shownText = (text: string): string => (
  text.length > CONTEXT_REVIEW.displayMax ? `${text.slice(0, CONTEXT_REVIEW.displayMax)}${CONTEXT_REVIEW.cut}` : text
);

export function ContextReviewCard({
  kind, text, flags, onApprove, onDismiss, onSaveNote, onSavePack,
}: {
  kind: 'compaction' | 'fork';
  text: string;
  flags: readonly ContextReviewFlag[];
  onApprove: () => void;
  onDismiss: () => void;
  onSaveNote: (note: string) => void;
  onSavePack: (text: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [showMissing, setShowMissing] = useState(false);
  const C = CONTEXT_REVIEW;
  const missing = flags.filter((f) => f.kind === 'missing-path');
  const otherFlags = flags.filter((f) => f.kind !== 'missing-path');
  return (
    <section role="region" aria-label={kind === 'compaction' ? C.titleCompaction : C.titleFork} data-testid="context-review" data-review-kind={kind}
      className="transcript-card mb-1 flex flex-col gap-1 border-border bg-card px-2.5 py-1.5 text-xs text-foreground">
      <p className="text-xs font-normal text-muted-foreground">{kind === 'compaction' ? C.titleCompaction : C.titleFork}</p>
      {kind === 'compaction' ? <p className="text-xs text-muted-foreground">{C.applied}</p> : null}
      <p data-testid="context-review-summary" className="whitespace-pre-wrap text-xs text-muted-foreground">{shownText(text)}</p>
      {otherFlags.length > 0 ? (
        <ul data-testid="context-review-flags" className="list-disc pl-4 text-xs">
          {otherFlags.map((f) => <li key={`${f.kind}:${f.detail}`}>{flagLine(f)}</li>)}
        </ul>
      ) : null}
      {missing.length > 0 ? (
        <div data-testid="context-review-missing" className="text-xs">
          <Button variant="quiet" size="sm" data-testid="context-review-missing-toggle" aria-expanded={showMissing}
             onClick={() => setShowMissing((v) => !v)} className="underline underline-offset-2">
            {C.missingPaths(missing.length)}
          </Button>
          {showMissing ? (
            <ul className="mt-1 list-disc pl-4">
              {missing.map((f) => <li key={f.detail}>{f.detail}</li>)}
            </ul>
          ) : null}
        </div>
      ) : null}
      {editing ? (
        <label className="flex flex-col gap-1 text-xs">
          <span>{kind === 'compaction' ? C.noteLabel : C.titleFork}</span>
          <Textarea data-testid="context-review-editor" value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} />
          <span>
            <Button type="button" size="sm" variant="secondary" data-testid="context-review-save"
              onClick={() => { if (kind === 'compaction') onSaveNote(draft); else onSavePack(draft); setEditing(false); }}>
              {kind === 'compaction' ? C.saveNote : C.savePack}
            </Button>
          </span>
        </label>
      ) : null}
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="primary" data-testid="context-review-approve" onClick={onApprove}>{C.approve}</Button>
        <Button type="button" size="sm" variant="secondary" data-testid="context-review-edit"
          onClick={() => { setDraft(kind === 'fork' ? text : ''); setEditing(true); }}>{C.edit}</Button>
        <Button type="button" size="sm" variant="secondary" data-testid="context-review-dismiss" onClick={onDismiss}>{C.dismiss}</Button>
      </div>
    </section>
  );
}

/** The card for the chat in front. Hidden while either Labs switch is off. */
export function ContextReviewAboveSend({
  draftText, setDraftText, sessionId, projectId, refreshKey,
}: {
  draftText: string;
  setDraftText: (text: string) => void;
  sessionId: string | null;
  projectId: string | null;
  refreshKey: number;
}) {
  const client = useClient();
  const review = useLab(CONTEXT_REVIEW.labId);
  const changes = useLab(CONTEXT_CHANGES.labId);
  const fork = useIdx((s) => s.forkPending);
  const bypass = useIdx((s) => (sessionId ? s.sessions[sessionId]?.permissionMode : null) ?? s.draft.mode) === 'bypass';
  const allowed = !!projectId && review.allows({ projectId }) && changes.allows({ projectId });
  const [snap, setSnap] = useState<ContextSnapshot | null>(null);
  const [flags, setFlags] = useState<ContextReviewFlag[]>([]);
  const [done, setDone] = useState<Record<string, true>>(() => Object.fromEntries(seenCards().map((k) => [k, true as const])));
  const [notes, setNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!allowed || !sessionId) { setSnap(null); return; }
    let live = true;
    client.call('session.contextChanges', { sessionId }).then(
      (v) => { if (live) setSnap(v?.current ?? null); },
      () => { if (live) setSnap(null); },
    );
    return () => { live = false; };
  }, [allowed, sessionId, client, refreshKey]);

  const summary = snap?.compactionSummary ?? null;
  const compactKey = sessionId && summary ? `c:${sessionId}:${digest(summary)}` : null;
  const forkHere = !sessionId && !!fork && fork.via !== 'handoff' && fork.projectId === projectId && draftText.trim().length > 0;
  const forkKey = forkHere && fork ? `f:${fork.parentId}` : null;
  const openKey = allowed
    ? ((compactKey && !done[compactKey] ? compactKey : null) ?? (forkKey && !done[forkKey] ? forkKey : null))
    : null;
  const kind: 'compaction' | 'fork' | null = openKey?.startsWith('c:') ? 'compaction' : openKey ? 'fork' : null;

  useEffect(() => {
    if (bypass || !openKey || !projectId || !kind) { setFlags([]); return; }
    let live = true;
    const text = kind === 'compaction' ? (summary ?? '') : draftText;
    const at = kind === 'compaction' ? (snap?.at ?? 0) : Date.now();
    const chatId = kind === 'compaction' ? sessionId ?? undefined : fork?.parentId;
    client.call('session.contextReview', { projectId, text, at, compaction: kind === 'compaction', ...(chatId ? { chatId } : {}) }).then(
      (r) => { if (live) setFlags(r.flags); },
      () => { if (live) setFlags([]); },
    );
    return () => { live = false; };
    // The fork text is read when the card opens. Typing in the box must not re-flag on every key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey, projectId, client, kind, bypass]);

  const noteKey = compactKey ?? (fork ? `f:${fork.parentId}` : null);
  const note = noteKey ? notes[noteKey] : undefined;

  if (!allowed) return null;
  const close = (): void => {
    if (!openKey) return;
    if (compactKey === openKey) keepSeen(openKey);
    setDone((d) => ({ ...d, [openKey]: true }));
  };
  return (
    <>
      {/* A compaction summary opens by itself, so it never ranks over a request or a blocker. A fork pack is the person's own doing. */}
      {!bypass && kind && openKey ? (
        <SlotItem rank={kind === 'fork' ? 'opened' : 'quiet'} order={kind === 'fork' ? 3 : 2} line={CALM_SCREEN.slot.context}>
        <ContextReviewCard
          kind={kind}
          text={kind === 'compaction' ? (summary ?? '') : draftText}
          flags={flags}
          onApprove={close}
          onDismiss={close}
          onSaveNote={(n) => {
            const text = n.trim().slice(0, CHAT_MEMORY.appendMaxChars);
            if (!compactKey || !sessionId || !text) return;
            setNotes((s) => ({ ...s, [compactKey]: text }));
            void client.call('context.append', { chatId: sessionId, entry: { kind: 'decision', text } })
              .catch((e: unknown) => { setNotes((s) => ({ ...s, [compactKey]: '' })); toast({ title: CONTEXT_REVIEW.noteFailed, description: errorMessage(e), tone: 'error' }); });
          }}
          onSavePack={(t) => setDraftText(t)}
        />
        </SlotItem>
      ) : null}
      {note ? <p data-testid="context-review-note" className="mb-2 px-1 text-xs text-muted-foreground">{CONTEXT_REVIEW.noteLabel}: {note}</p> : null}
    </>
  );
}
