import { useState } from 'react';
import { IntelSettings } from '../IntelSettings';
import { LayeredDefaults } from '../LayeredDefaults';
import { LessonsRow } from '../LessonsRow';
import { PlacedLabs } from '../LabsSettings';
import { AdvancedFold, Sections } from '../row';
import { SharedInstructions } from '../SharedInstructions';
import { WorkingRules } from '../WorkingRules';
import { advancedCount } from './count';

/**
 * Rules & memory (ticket 1165): Working rules · Shared instructions (one table) · Context pointers · Lessons, then one closed fold, Templates and
 * instructions. The "Applies to" choice in Working rules also picks whose texts the fold edits, so the page owns it.
 */
export function Rules() {
  const [scope, setScope] = useState('user');
  return (
    <Sections>
      <WorkingRules scope={scope} onScope={setScope} />
      <SharedInstructions />
      <IntelSettings />
      <LessonsRow />
      <PlacedLabs home="rules" name="Memory" />
      <AdvancedFold count={advancedCount('rules')}>
        <LayeredDefaults projectId={scope === 'user' ? undefined : scope} />
      </AdvancedFold>
    </Sections>
  );
}
