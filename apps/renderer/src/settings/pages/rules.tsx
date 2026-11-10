import { SHARED_INSTRUCTIONS } from '@idx/protocol/config-shared-instructions';
import { INTEL_POINTERS, WORKING_RULES } from '#config';
import { IntelSettings } from '../IntelSettings';
import { Section, Sections } from '../row';
import { SharedInstructions } from '../SharedInstructions';
import { WorkingRules } from '../WorkingRules';

/**
 * Rules & memory (ticket 1165, L0): the three pages that were Working rules, Shared instructions and Shared context, now one page of three sections with today's
 * components. Lane L2 makes the instructions one table and adds the Lessons row. `instructions` and `context` links scroll to their section.
 */
export function Rules() {
  return (
    <Sections>
      <Section name={WORKING_RULES.section} bare><WorkingRules /></Section>
      <Section name={SHARED_INSTRUCTIONS.section} bare><SharedInstructions /></Section>
      <Section name={INTEL_POINTERS.section} bare><IntelSettings /></Section>
    </Sections>
  );
}
