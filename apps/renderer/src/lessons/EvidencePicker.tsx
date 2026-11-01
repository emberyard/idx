import { LESSONS } from '#config';
import { useMemo, useState } from 'react';
import type { LessonEvidence } from '../host/rpc';
import { useIdx } from '../store/context';
import { Button, Input } from '../ui';
import { collectEvidence, type EvidenceGroup, evidenceKey } from './evidenceSources';

const C = LESSONS.copy.evidence;
const GROUPS: EvidenceGroup[] = ['message', 'file', 'command'];

/**
 * ticket 522: pick evidence from the chat in front: a message, a file one of its tools touched, a command and its output. Each one keeps a link back
 * to the chat (and the step in it). Reads what the window already holds; nothing is sent anywhere.
 */
export function EvidencePicker({ sessionId, attached, full, onAdd }: { sessionId: string | null; attached: readonly LessonEvidence[]; full: boolean; onAdd: (e: LessonEvidence) => void }) {
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] : undefined));
  const [filter, setFilter] = useState('');
  const options = useMemo(() => (sessionId && messages ? collectEvidence(messages, sessionId) : []), [messages, sessionId]);
  const have = useMemo(() => new Set(attached.map((e) => evidenceKey(e))), [attached]);
  if (!sessionId) return <p data-evidence-picker className="text-xs text-muted-foreground">{C.noChat}</p>;
  const q = filter.trim().toLowerCase();
  const shown = options.filter((o) => !q || `${o.label} ${o.detail}`.toLowerCase().includes(q));
  return (
    <div data-evidence-picker className="flex flex-col gap-2 rounded-lg border border-border p-2">
      <Input aria-label={C.pickerSearch} placeholder={C.pickerSearch} value={filter} maxLength={LESSONS.limits.queryChars} onChange={(e) => setFilter(e.target.value)} />
      {full ? <p className="text-xs text-muted-foreground">{C.maxReached}</p> : null}
      {shown.length === 0 ? <p className="text-xs text-muted-foreground">{C.nothing}</p> : GROUPS.map((g) => {
        const rows = shown.filter((o) => o.group === g);
        if (rows.length === 0) return null;
        return (
          <section key={g} aria-label={C.groups[g]} className="flex flex-col gap-1">
            <h4 className="text-xs font-medium text-muted-foreground">{C.groups[g]}</h4>
            <ul className="flex max-h-44 flex-col gap-1 overflow-y-auto">
              {rows.map((o) => {
                const done = have.has(o.key);
                return (
                  <li key={o.key} data-evidence-option={o.group} className="flex items-start gap-2 text-sm">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate" title={o.label}>{o.label}</span>
                      {o.detail ? <span className="truncate text-xs text-muted-foreground" title={o.detail}>{o.detail}</span> : null}
                    </span>
                    <Button size="xs" variant="ghost" disabled={done || full} onClick={() => onAdd(o.evidence)}>{done ? C.attached : C.attach}</Button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
