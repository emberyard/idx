import { LESSONS } from '#config';
import { useAsync } from '../lib/useAsync';
import { openLessons } from '../lessons/lessonsUi';
import { useClient } from '../store/context';
import { useLab } from '../store/labs';
import { Button } from '../ui';
import { Section, SettingRow } from './row';

const C = LESSONS.copy;

/** ticket 1165, Rules & memory ▸ Lessons: how many lessons are kept, and Open (the same dialog as ⌘K "Lessons…"; nothing new happens here). */
export function LessonsRow() {
  const client = useClient();
  const lab = useLab(LESSONS.labId);
  const allowed = lab.allows();
  const list = useAsync(() => (allowed ? client.call('lesson.search', { limit: LESSONS.limits.listMax }) : Promise.resolve(null)), [client, allowed]);
  const n = list.data?.length;
  const count = n === undefined ? undefined : `${n >= LESSONS.limits.listMax ? `${n}+` : n} ${n === 1 ? 'lesson' : 'lessons'}`;
  return (
    <Section name={C.title} title={C.title}>
      <SettingRow label={C.title} {...(allowed ? (count ? { help: count } : {}) : { help: C.off })}>
        <Button size="sm" variant="secondary" disabled={!allowed} data-testid="lessons-open" onClick={openLessons}>Open</Button>
      </SettingRow>
    </Section>
  );
}
