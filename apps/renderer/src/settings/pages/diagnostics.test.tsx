import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../../test/fakeHost';
import { renderWithIdx } from '../../test/render';
import { ApprovalsLog } from '../ApprovalSettings';
import { HostSettingsProvider } from '../row';

const entry = (id: string, ruleId: string) => ({ id, ts: 1, sessionId: 's', tool: 'Bash', summary: `run ${id}`, level: 'caution' as const, ruleId, reason: 'because', outcome: 'asked' as const });

describe('Diagnostics ▸ Approvals log (IDX-1165)', () => {

});
