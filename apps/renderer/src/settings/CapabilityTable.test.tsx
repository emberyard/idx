import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AGENT_FEATURES, CLI_FEATURES, agentFeatureMatrix } from '#config';
import { CapabilityTable } from './CapabilityTable';

describe('What works with each agent', () => {
  it('shows every capability for every agent, each cell a plain word with its reason', () => {
    render(<CapabilityTable />);
    const table = screen.getByRole('table', { name: AGENT_FEATURES.title });
    for (const a of CLI_FEATURES.clis) expect(within(table).getByRole('columnheader', { name: CLI_FEATURES.names[a] })).toBeInTheDocument();
    for (const r of agentFeatureMatrix()) {
      const row = table.querySelector(`[data-capability="${r.id}"]`)!;
      expect(row).not.toBeNull();
      for (const a of CLI_FEATURES.clis) {
        const c = r.cells[a];
        const cell = row.querySelector(`[data-agent="${a}"]`)!;
        expect(cell.textContent).toBe(AGENT_FEATURES.states[c.state]);
        expect(within(cell as HTMLElement).getByLabelText(new RegExp(c.note.slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).toBeInTheDocument();
      }
    }
  });
});
