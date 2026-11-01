import { LESSONS } from '#config';
import type { Lesson, LessonConflict } from '../host/rpc';
import { Segmented } from '../ui';

const C = LESSONS.copy.contradiction;
export type ConflictChoice = 'supersede' | 'keep';

const reasonOf = (c: LessonConflict): string => (c.kind === 'words' && c.words ? C.reasonWords(c.words[0], c.words[1]) : C.reasonNegation);

function Side({ heading, title, symptom, fix, note }: { heading: string; title: string; symptom: string; fix: string; note?: string }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 rounded-lg border border-border p-2 text-sm">
      <span className="text-xs font-medium text-muted-foreground">{heading}</span>
      <span className="break-words font-medium">{title}</span>
      <p className="whitespace-pre-wrap break-words text-muted-foreground">{symptom}</p>
      <p className="whitespace-pre-wrap break-words">{fix}</p>
      {note ? <span className="text-xs text-subtle-foreground">{note}</span> : null}
    </div>
  );
}

/**
 * ticket 522: the new lesson beside each saved one that looks like it says the opposite, to replace it (the earlier one is kept, marked Superseded)
 * or keep both. Nothing is decided for the person: the default is Keep both.
 */
export function ConflictCompare({ draft, conflicts, choices, onChoose }: {
  draft: Pick<Lesson, 'title' | 'symptom' | 'fix'>;
  conflicts: readonly LessonConflict[];
  choices: Readonly<Record<string, ConflictChoice>>;
  onChoose: (id: string, c: ConflictChoice) => void;
}) {
  return (
    <div data-conflicts className="flex flex-col gap-3">
      <h3 className="text-sm font-medium">{C.heading}</h3>
      <p className="text-xs text-muted-foreground">{C.explain}</p>
      {conflicts.map((c) => (
        <div key={c.lesson.id} data-conflict={c.lesson.id} data-choice={choices[c.lesson.id] ?? 'keep'} className="flex flex-col gap-2">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Side heading={C.yours} title={draft.title} symptom={draft.symptom} fix={draft.fix} />
            <Side heading={C.earlier} title={c.lesson.title} symptom={c.lesson.symptom} fix={c.lesson.fix} note={C.why(reasonOf(c))} />
          </div>
          <Segmented label={C.heading} size="sm" value={choices[c.lesson.id] ?? 'keep'} onValueChange={(v) => onChoose(c.lesson.id, v)}
            options={[{ value: 'keep', label: C.keepBoth, hint: C.keepBothTip }, { value: 'supersede', label: C.supersede, hint: C.supersedeTip }]} />
        </div>
      ))}
    </div>
  );
}
