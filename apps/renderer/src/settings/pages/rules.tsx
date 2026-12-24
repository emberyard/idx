import { LESSONS } from '#config';
import { SHARED_INSTRUCTIONS } from '@idx/protocol/config-shared-instructions';
import { useState } from 'react';
import { IntelSettings } from '../IntelSettings';
import { LayeredDefaults } from '../LayeredDefaults';
import { LessonsRow } from '../LessonsRow';
import { MemoryRow } from '../MemoryRow';
import { AdvancedFold, Sections } from '../row';
import { SharedInstructions } from '../SharedInstructions';
import { WorkingRules } from '../WorkingRules';
import { advancedCount } from './count';

/** The sections behind the fold: a link that names one opens it. */
const ADVANCED = [SHARED_INSTRUCTIONS.section, 'Notes for agents', LESSONS.copy.title] as const;

/**
 * Rules & memory (ticket 1165): Working rules · Memory, then one closed fold (ticket 1899): Shared instructions, Notes for agents, Lessons, Templates and
 * instructions. The "Applies to" choice in Working rules also picks whose texts the fold edits, so the page owns it.
 */
export function Rules() {
  const [scope, setScope] = useState('user');
  return (
    <Sections>
      <WorkingRules scope={scope} onScope={setScope} />
      <MemoryRow />
      <AdvancedFold count={advancedCount('rules')} sections={ADVANCED}>
        <SharedInstructions />
        <IntelSettings />
        <LessonsRow />
        <LayeredDefaults projectId={scope === 'user' ? undefined : scope} />
      </AdvancedFold>
    </Sections>
  );
}
