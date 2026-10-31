import { LESSONS } from '#config';
import { useEffect, useRef, useState } from 'react';
import type { Lesson } from '../host/rpc';
import { relativeAge } from '../lib/format';
import { useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { projectLabel } from '../store/selectors';
import { Button, Dialog, Input, toast } from '../ui';
import { type LessonDraft, useLessonsUi } from './lessonsUi';

const C = LESSONS.copy;
const L = LESSONS.limits;
const field = 'w-full rounded-lg border border-field-border bg-background px-2.5 py-1.5 text-sm text-foreground shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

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
  const [busy, setBusy] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => { titleRef.current?.focus(); }, []);
  const ok = title.trim() !== '' && symptom.trim() !== '' && fix.trim() !== '';
  const submit = async () => {
    if (!ok || busy) return;
    setBusy(true);
    try {
      await client.call('lesson.add', {
        title: title.trim(), symptom: symptom.trim(), fix: fix.trim(), sessionId: draft.sessionId, projectId: draft.projectId, cli: draft.cli,
        ...(draft.promptId ? { evidence: [{ kind: 'message' as const, label: 'The question', ref: draft.promptId }] } : {}),
      });
      toast({ title: C.saved });
      onClose();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : String(err) });
      setBusy(false);
    }
  };
  return (
    <form className="flex flex-col gap-3 p-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">{C.fields.title}
        <Input ref={titleRef} value={title} maxLength={L.title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">{C.fields.symptom}
        <textarea className={field} rows={3} value={symptom} maxLength={L.symptom} onChange={(e) => setSymptom(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">{C.fields.fix}
        <textarea className={field} rows={5} value={fix} maxLength={L.fix} onChange={(e) => setFix(e.target.value)} />
      </label>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>{C.cancel}</Button>
        <Button type="submit" disabled={!ok || busy}>{C.save}</Button>
      </div>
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

function LessonRows({ onClose }: { onClose: () => void }) {
  const client = useClient();
  const projects = useIdx((s) => s.projects);
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<Lesson[] | null>(null);
  const [rev, setRev] = useState(0);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      client.call('lesson.search', { ...(query.trim() ? { query: query.trim() } : {}) }).then(
        (r) => { if (live) setRows(r); },
        (err: unknown) => { if (live) { setRows([]); toast({ title: err instanceof Error ? err.message : String(err) }); } },
      );
    }, LESSONS.limits.searchDebounceMs);
    return () => { live = false; clearTimeout(t); };
  }, [client, query, rev]);
  useEffect(() => client.on('lessons.changed', () => setRev((n) => n + 1)), [client]);
  const mark = (id: string, status: Lesson['status']) => void client.call('lesson.setStatus', { id, status }).then(() => setRev((n) => n + 1), () => undefined);
  const titleOf = (id: string | null) => rows?.find((r) => r.id === id)?.title ?? '';
  return (
    <div className="flex min-h-0 flex-col gap-3 p-4">
      <Input autoFocus aria-label={C.searchPlaceholder} placeholder={C.searchPlaceholder} value={query} maxLength={LESSONS.limits.queryChars} onChange={(e) => setQuery(e.target.value)} />
      {rows === null ? null : rows.length === 0 ? <p className="text-sm text-muted-foreground">{query.trim() ? C.noMatch : C.empty}</p> : (
        <ul className="flex min-h-0 flex-col gap-2 overflow-y-auto">
          {rows.map((r) => (
            <li key={r.id} data-lesson={r.id} data-status={r.status} className="flex flex-col gap-1 rounded-lg border border-border p-3 text-sm">
              <div className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate font-medium" title={r.title}>{r.title}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{C.statusLabel[r.status]}</span>
              </div>
              <p className="whitespace-pre-wrap break-words text-muted-foreground">{r.symptom}</p>
              <p className="whitespace-pre-wrap break-words">{r.fix}</p>
              <p className="text-xs text-subtle-foreground">
                {[r.projectId ? (projects[r.projectId] ? projectLabel(projects[r.projectId]!) : '') : C.noProject, r.cli ?? '', relativeAge(r.createdAt)].filter(Boolean).join(' · ')}
                {r.status === 'disputed' && r.byId ? ` · ${C.disputedBy(titleOf(r.byId) || '…')}` : ''}
              </p>
              <div className="flex gap-2">
                {r.status === 'active' ? <><Button size="xs" variant="ghost" onClick={() => mark(r.id, 'superseded')}>{C.markSuperseded}</Button><Button size="xs" variant="ghost" onClick={() => mark(r.id, 'false')}>{C.markFalse}</Button></> : <Button size="xs" variant="ghost" onClick={() => mark(r.id, 'active')}>{C.markActive}</Button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end"><Button variant="ghost" onClick={onClose}>{C.close}</Button></div>
    </div>
  );
}
