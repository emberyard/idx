import { LIMIT_CONTINUE } from '#config';
import { SpendRows } from '../SpendSettings';
import { type Choice, Section, Sections, SegmentedRow } from '../row';

const LIMIT_MODE = { read: (raw: unknown): 'ask' | 'auto' => (raw === 'auto' ? 'auto' : 'ask'), write: (v: 'ask' | 'auto') => v, default: 'ask' as const };
const LIMIT_CHOICES: readonly Choice<'ask' | 'auto'>[] = [{ value: 'ask', label: LIMIT_CONTINUE.ask }, { value: 'auto', label: LIMIT_CONTINUE.auto }];

/** Spend alerts and what happens when a usage limit hits. They live on two stored pages. */
export function LimitsPage() {
  return (
    <Sections>
      <Section name="Spend alerts"><SpendRows /></Section>
      <Section name="Usage limits"><SegmentedRow<'ask' | 'auto'> k="limitContinueMode" enc={LIMIT_MODE} options={LIMIT_CHOICES} more={LIMIT_CONTINUE.terms} /></Section>
    </Sections>
  );
}
