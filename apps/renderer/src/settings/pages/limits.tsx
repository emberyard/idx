import { LIMIT_CARD } from '#config';
import { SpendRows } from '../SpendSettings';
import { Section, Sections, SwitchRow } from '../row';

/** Spend alerts and the usage-limit switch, together. They live on two stored pages. */
export function LimitsPage() {
  return (
    <Sections>
      <Section name="Spend alerts"><SpendRows /></Section>
      <Section name="Usage limits"><SwitchRow k="limitAutoContinue" more={LIMIT_CARD.copy.setting.more} /></Section>
    </Sections>
  );
}
