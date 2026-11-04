import { CONTEXT_CHANGES, CONTEXT_REVIEW } from '#config';
import type { ContextReviewFlag, ContextSnapshot } from '@idx/protocol/schemas';
import { useEffect, useState } from 'react';
import { Button } from '../ui';
import { useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';

/**
 * Ticket 757 slice 2. A card above Send when a new compaction summary or a fork pack is about to be used.
 * ticket 818: information only. It never blocks sending. Approve and Dismiss only close the card. Edit writes a note (compaction) or back into the box (fork).
 * In Bypass mode it is approved without asking and shows one quiet line.
 */

const flagLine = (f: ContextReviewFlag): string => {
  if (f.kind === 'newer-note') return CONTEXT_REVIEW.newerNote(f.detail);
  return CONTEXT_REVIEW.decisionAfter;
};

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
      className="mb-1 flex flex-col gap-1 rounded-lg border border-border bg-muted/60 px-2.5 py-1.5 text-xs text-foreground">
      <p className="text-xs font-medium">{kind === 'compaction' ? C.titleCompaction : C.titleFork}</p>
      {kind === 'compaction' ? <p className="text-xs text-muted-foreground">{C.applied}</p> : null}
      <p data-testid="context-review-summary" className="max-h-20 overflow-auto whitespace-pre-wrap text-xs text-muted-foreground">{shownText(text)}</p>
      {otherFlags.length > 0 ? (
        <ul data-testid="context-review-flags" className="list-disc pl-4 text-xs">
          {otherFlags.map((f) => <li key={`${f.kind}:${f.detail}`}>{flagLine(f)}</li>)}
        </ul>
      ) : null}
      {missing.length > 0 ? (
        <div data-testid="context-review-missing" className="text-xs">
          <button type="button" data-testid="context-review-missing-toggle" aria-expanded={showMissing}
            className="underline underline-offset-2" onClick={() => setShowMissing((v) => !v)}>
            {C.missingPaths(missing.length)}
          </button>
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
          <textarea data-testid="context-review-editor" value={draft} onChange={(e) => setDraft(e.target.value)}
            className="min-h-16 rounded-lg border border-field-border bg-background px-2 py-1 text-sm text-foreground" />
          <span>
            <Button type="button" size="xs" variant="secondary" data-testid="context-review-save"
              onClick={() => { if (kind === 'compaction') onSaveNote(draft); else onSavePack(draft); setEditing(false); }}>
              {kind === 'compaction' ? C.saveNote : C.savePack}
            </Button>
          </span>
        </label>
      ) : null}
      <div className="flex gap-2">
        <Button type="button" size="xs" variant="primary" data-testid="context-review-approve" onClick={onApprove}>{C.approve}</Button>
        <Button type="button" size="xs" variant="secondary" data-testid="context-review-edit"
          onClick={() => { setDraft(kind === 'fork' ? text : ''); setEditing(true); }}>{C.edit}</Button>
        <Button type="button" size="xs" variant="outline" data-testid="context-review-dismiss" onClick={onDismiss}>{C.dismiss}</Button>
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
  const [done, setDone] = useState<Record<string, true>>({});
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
  const compactKey = sessionId && summary ? `c:${sessionId}:${summary}` : null;
  const forkHere = !sessionId && !!fork && fork.projectId === projectId && draftText.trim().length > 0;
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
  return (
    <>
      {bypass && kind && openKey && !autoSeen.has(openKey) ? <AutoNote noteKey={openKey} text={kind === 'compaction' ? CONTEXT_REVIEW.autoApprovedCompaction : CONTEXT_REVIEW.autoApprovedFork} /> : null}
      {!bypass && kind && openKey ? (
        <ContextReviewCard
          kind={kind}
          text={kind === 'compaction' ? (summary ?? '') : draftText}
          flags={flags}
          onApprove={() => setDone((d) => ({ ...d, [openKey]: true }))}
          onDismiss={() => setDone((d) => ({ ...d, [openKey]: true }))}
          onSaveNote={(n) => { if (compactKey) setNotes((s) => ({ ...s, [compactKey]: n })); }}
          onSavePack={(t) => setDraftText(t)}
        />
      ) : null}
      {note ? <p data-testid="context-review-note" className="mb-2 px-1 text-xs text-muted-foreground">{CONTEXT_REVIEW.noteLabel}: {note}</p> : null}
    </>
  );
}

/**
 * ticket 945: the Bypass note says once that a compaction or hand-off went through, then goes (the transcript's compaction row keeps the
 * record). Before, it stood above the box for the rest of the chat and read like a state that never ended. Per window, never stored.
 */
const autoSeen = new Set<string>();
function AutoNote({ noteKey, text }: { noteKey: string; text: string }) {
  const [shown, setShown] = useState(true);
  useEffect(() => {
    const t = window.setTimeout(() => { autoSeen.add(noteKey); setShown(false); }, CONTEXT_REVIEW.autoNoteMs);
    return () => window.clearTimeout(t);
  }, [noteKey]);
  return shown ? <p data-testid="context-review-auto" className="mb-1 px-1 text-xs text-muted-foreground">{text}</p> : null;
}
