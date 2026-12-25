import { FailedLine } from '../ui/FailedLine';
import { failToast } from '../ui/Toast';
import { FAIL_TITLE } from '@idx/protocol/config-plain-failure';
import { LESSONS } from '#config';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Lesson, LessonConflict, LessonEvidence, Message } from '../host/rpc';
import { relativeAge } from '../lib/format';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { useLab } from '../store/labs';
import { projectLabel, selectActiveSessionId } from '../store/selectors';
import { Button, Card, Dialog, DialogFooter, IconButton, Input, Row, Textarea, toast, Tooltip, Truncate } from '../ui';
import { type ConflictChoice, ConflictCompare } from './ConflictCompare';
import { EvidencePicker } from './EvidencePicker';
import { type LessonDraft, useLessonsUi } from './lessonsUi';
import { useResync } from '../store/resync';

const C = LESSONS.copy;
const L = LESSONS.limits;

/** ticket 522: mounted once in the app. Both dialogs exist only while Labs ▸ Lessons is on. */
export function Lessons() {
  const lab = useLab(LESSONS.labId);
  const list = useLessonsUi((s) => s.list);
  const save = useLessonsUi((s) => s.save);
  if (!lab.allows()) return null;
  return (
    <>
      <LessonList open={list} onClose={() => useLessonsUi.setState({ list: false })} />
      <SaveLesson draft={save} onClose={() => useLessonsUi.setState({ save: null })} />
    </>
  );
}

function SaveLesson({ draft, onClose }: { draft: LessonDraft | null; onClose: () => void }) {
  return (
    <Dialog open={draft !== null} onOpenChange={(o) => { if (!o) onClose(); }} title={C.dialogSave} description={C.description}>
      {draft ? <SaveForm draft={draft} onClose={onClose} /> : null}
    </Dialog>
  );
}

function SaveForm({ draft, onClose }: { draft: LessonDraft; onClose: () => void }) {
  const client = useClient();
  const [title, setTitle] = useState('');
  const [symptom, setSymptom] = useState('');
  const [fix, setFix] = useState(draft.fix.slice(0, L.fix));
  const [tags, setTags] = useState('');
  const [evidence, setEvidence] = useState<LessonEvidence[]>(draft.promptId ? [{ kind: 'message', label: 'The question', ref: draft.promptId, sessionId: draft.sessionId, messageId: draft.promptId }] : []);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  /** null = not compared yet; a list = the earlier lessons that look opposite, shown beside this one before anything is saved. */
  const [conflicts, setConflicts] = useState<LessonConflict[] | null>(null);
  const [choices, setChoices] = useState<Record<string, ConflictChoice>>({});
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => { titleRef.current?.focus(); }, []);
  const ok = title.trim() !== '' && symptom.trim() !== '' && fix.trim() !== '';
  const tagList = tags.split(',').map((t) => t.trim().slice(0, LESSONS.tags.chars)).filter(Boolean).slice(0, LESSONS.tags.max);
  const body = () => ({ title: title.trim(), symptom: symptom.trim(), fix: fix.trim() });
  const save = async (supersedes: string[]) => {
    try {
      await client.call('lesson.add', {
        ...body(), sessionId: draft.sessionId, projectId: draft.projectId, cli: draft.cli,
        ...(evidence.length > 0 ? { evidence } : {}), ...(tagList.length > 0 ? { tags: tagList } : {}), ...(supersedes.length > 0 ? { supersedes } : {}),
      });
      toast({ title: C.saved });
      onClose();
    } catch (err) {
      failToast(FAIL_TITLE.saveLesson, err);
      setBusy(false);
    }
  };
  const submit = async () => {
    if (!ok || busy) return;
    setBusy(true);
    if (conflicts !== null) { await save(conflicts.filter((c) => choices[c.lesson.id] === 'supersede').map((c) => c.lesson.id)); return; }
    // The check reads saved lessons only. If it cannot run, the lesson is still saved: it never blocks keeping a lesson.
    const found = await client.call('lesson.check', { ...body(), projectId: draft.projectId, ...(tagList.length > 0 ? { tags: tagList } : {}) }).catch(() => []) ?? [];
    if (found.length === 0) { await save([]); return; }
    setConflicts(found);
    setBusy(false);
  };
  return (
    <form className="flex max-h-[80vh] flex-col gap-3 overflow-y-auto p-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {conflicts === null ? (
        <>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">{C.fields.title}
            <Input ref={titleRef} value={title} maxLength={L.title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">{C.fields.symptom}
            <Textarea rows={3} value={symptom} maxLength={L.symptom} onChange={(e) => setSymptom(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">{C.fields.fix}
            <Textarea rows={5} value={fix} maxLength={L.fix} onChange={(e) => setFix(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">{C.fields.tags}
            <Input value={tags} onChange={(e) => setTags(e.target.value)} />
          </label>
          <EvidenceList evidence={evidence} onRemove={(i) => setEvidence((list) => list.filter((_, k) => k !== i))} />
          <div>
            <Button size="sm" variant="ghost" onClick={() => setPicking((v) => !v)}>{C.evidence.add}</Button>
            {picking ? <EvidencePicker sessionId={draft.sessionId} attached={evidence} full={evidence.length >= L.evidence} onAdd={(e) => setEvidence((list) => (list.length >= L.evidence ? list : [...list, e]))} /> : null}
          </div>
        </>
      ) : <ConflictCompare draft={{ title: title.trim(), symptom: symptom.trim(), fix: fix.trim() }} conflicts={conflicts} choices={choices} onChoose={(id, c) => setChoices((m) => ({ ...m, [id]: c }))} />}
      <DialogFooter className="p-0">
        {conflicts !== null ? <Button variant="ghost" onClick={() => { setConflicts(null); setChoices({}); }}>{C.back}</Button> : null}
        <Button variant="ghost" onClick={onClose}>{C.cancel}</Button>
        <Button variant="primary" type="submit" disabled={!ok || busy}>{busy && conflicts === null ? C.contradiction.checking : C.save}</Button>
      </DialogFooter>
    </form>
  );
}

function LessonList({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }} title={C.title} description={C.description} className="max-w-browser">
      {open ? <LessonRows onClose={onClose} /> : null}
    </Dialog>
  );
}

function EvidenceList({ evidence, onRemove, onGo }: { evidence: readonly LessonEvidence[]; onRemove?: (i: number) => void; onGo?: (e: LessonEvidence) => void }) {
  if (evidence.length === 0) return <p className="text-xs text-muted-foreground">{C.evidence.none}</p>;
  return (
    <ul aria-label={C.evidence.heading} className="flex flex-col gap-1">
      {evidence.map((e, i) => (
        <li key={`${e.kind}-${e.ref}-${e.messageId ?? ''}-${i}`} data-evidence={e.kind}>
          <Row size="sm" title={e.label} titleFull={e.kind === 'message' ? e.label : e.ref}
            meta={<span className="flex items-center gap-1">{C.evidence.kinds[e.kind]}
              {onGo && e.sessionId ? <Button size="sm" variant="quiet" data-evidence-goto onClick={() => onGo(e)}>{C.evidence.goBack}</Button> : null}
              {onRemove ? <IconButton size="sm" variant="quiet" label={`${C.evidence.remove}: ${e.label}`} onClick={() => onRemove(i)}><X /></IconButton> : null}
            </span>} />
        </li>
      ))}
    </ul>
  );
}

function LessonRows({ onClose }: { onClose: () => void }) {
  const client = useClient();
  const actions = useActions();
  const store = useIdxStore();
  const projects = useIdx((s) => s.projects);
  const activeProjectId = useIdx((s) => s.activeProjectId);
  const activeSessionId = useIdx(selectActiveSessionId);
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<Lesson[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [rev, setRev] = useState(0);
  const [picking, setPicking] = useState<string | null>(null);
  const sync = useResync('lessons');
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      client.call('lesson.search', { ...(query.trim() ? { query: query.trim() } : {}) }).then(
        (r) => { if (live) { setRows(r); setFailed(false); } },
        () => { if (live) setFailed(true); },
      );
    }, LESSONS.limits.searchDebounceMs);
    return () => { live = false; clearTimeout(t); };
  }, [client, query, rev, sync]);
  useEffect(() => client.on('lessons.changed', () => setRev((n) => n + 1)), [client]);
  const mark = (id: string, status: Lesson['status']) => void client.call('lesson.setStatus', { id, status }).then(() => setRev((n) => n + 1), () => undefined);
  const titleOf = (id: string | null) => rows?.find((r) => r.id === id)?.title ?? '';
  const attach = (r: Lesson, e: LessonEvidence) => {
    if (r.evidence.length >= L.evidence) return;
    void client.call('lesson.update', { id: r.id, evidence: [...r.evidence, e] }).then(() => setRev((n) => n + 1), (err: unknown) => failToast(FAIL_TITLE.saveLesson, err));
  };
  const goBack = (e: LessonEvidence) => {
    const s = e.sessionId ? store.getState().sessions[e.sessionId] : undefined;
    if (!e.sessionId || !s) { toast({ title: C.evidence.goBackGone }); return; }
    onClose();
    void actions.revealMessage({ projectId: s.projectId, sessionId: e.sessionId, messageId: e.messageId ?? e.ref, ts: e.at ?? 0 });
  };
  // Copy as context: the best active lessons for what is typed here (else the last thing said in the chat in front) go into the message box.
  // Nothing is sent: the person reads it and sends it, or not.
  const copyContext = async () => {
    const said = query.trim() || lastUserText(store.getState().messages[activeSessionId ?? ''] ?? []).slice(0, L.queryChars);
    try {
      const out = await client.call('lesson.context', { ...(said ? { query: said } : {}), projectId: activeProjectId });
      if (!out || out.ids.length === 0) { toast({ title: C.contextNone }); return; }
      actions.mentionInComposer(out.text);
      toast({ title: C.contextPut(out.ids.length) });
      onClose();
    } catch (err) {
      failToast(FAIL_TITLE.copyLessons, err);
    }
  };
  return (
    <div className="flex min-h-0 flex-col gap-3 p-4">
      <div className="flex gap-2">
        <Input autoFocus aria-label={C.searchPlaceholder} placeholder={C.searchPlaceholder} value={query} maxLength={LESSONS.limits.queryChars} onChange={(e) => setQuery(e.target.value)} />
        <Tooltip label={C.copyContextTip}><Button variant="secondary" data-lessons-copy-context onClick={() => void copyContext()}>{C.copyContext}</Button></Tooltip>
      </div>
      {failed ? <FailedLine text={FAIL_TITLE.lessons} onRetry={() => setRev((n) => n + 1)} /> : null}
      {rows === null ? null : rows.length === 0 ? <p className="text-sm text-muted-foreground">{query.trim() ? C.noMatch : C.empty}</p> : (
        <ul className="flex min-h-0 flex-col gap-2 overflow-y-auto">
          {rows.map((r) => (
            <li key={r.id} data-lesson={r.id} data-status={r.status}><Card size="sm" className="flex flex-col gap-1 type-ui">
              <div className="flex items-baseline gap-2">
                <Truncate text={r.title} className="min-w-0 flex-1 font-medium" />
                <span className="shrink-0 text-xs text-muted-foreground">{C.statusLabel[r.status]}</span>
              </div>
              <p className="whitespace-pre-wrap break-words text-muted-foreground">{r.symptom}</p>
              <p className="whitespace-pre-wrap break-words">{r.fix}</p>
              <p className="text-xs text-muted-foreground">
                {[r.projectId ? (projects[r.projectId] ? projectLabel(projects[r.projectId]!) : '') : C.noProject, r.cli ?? '', relativeAge(r.createdAt), r.tags.length > 0 ? `${C.tagsLabel}: ${r.tags.join(', ')}` : ''].filter(Boolean).join(' · ')}
                {r.status === 'disputed' && r.byId ? ` · ${C.disputedBy(titleOf(r.byId) || '…')}` : ''}
                {r.status === 'superseded' && r.byId ? ` · ${C.supersededBy(titleOf(r.byId) || '…')}` : ''}
              </p>
              <EvidenceList evidence={r.evidence} onGo={goBack} />
              <div className="flex flex-wrap gap-2">
                {r.status === 'active' ? <><Button size="sm" variant="ghost" onClick={() => mark(r.id, 'superseded')}>{C.markSuperseded}</Button><Button size="sm" variant="ghost" onClick={() => mark(r.id, 'false')}>{C.markFalse}</Button></> : <Button size="sm" variant="ghost" onClick={() => mark(r.id, 'active')}>{C.markActive}</Button>}
                <Tooltip label={C.evidence.addTip}>
                  <Button size="sm" variant="ghost" data-lesson-add-evidence aria-expanded={picking === r.id} disabled={r.evidence.length >= L.evidence} onClick={() => setPicking((p) => (p === r.id ? null : r.id))}>{C.evidence.add}</Button>
                </Tooltip>
              </div>
              {picking === r.id ? <EvidencePicker sessionId={activeSessionId} attached={r.evidence} full={r.evidence.length >= L.evidence} onAdd={(e) => attach(r, e)} /> : null}
            </Card></li>
          ))}
        </ul>
      )}
      <DialogFooter className="p-0"><Button variant="ghost" onClick={onClose}>{C.close}</Button></DialogFooter>
    </div>
  );
}

/** The last thing the person said in a chat, as plain text (used to find lessons that match what they are working on). */
function lastUserText(messages: readonly Message[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'user') continue;
    const t = m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join(' ').replace(/\s+/g, ' ').trim();
    if (t) return t;
  }
  return '';
}
