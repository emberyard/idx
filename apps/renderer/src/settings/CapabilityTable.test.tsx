import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AGENT_FEATURES, CLI_FEATURES, agentFeatureMatrix } from '#config';
import { CapabilityTable } from './CapabilityTable';

describe('What works with each agent', () => {
  it('shows every capability for every agent, each cell a plain word with its reason', () => {
    render(<CapabilityTable />);
    const table = screen.getByRole('table', { name: AGENT_FEATURES.title });
    for (const r of agentFeatureMatrix()) expect(within(table).getByRole('columnheader', { name: r.label })).toBeInTheDocument();
    for (const a of CLI_FEATURES.clis) {
      const row = table.querySelector(`[data-agent-row="${a}"]`)!;
      expect(row).not.toBeNull();
      expect(row.textContent).toContain(CLI_FEATURES.names[a]);
      for (const r of agentFeatureMatrix()) {
        const c = r.cells[a];
        const cell = row.querySelector(`[data-capability="${r.id}"]`)!;
        expect(cell.textContent).toBe(AGENT_FEATURES.states[c.state]);
        expect(within(cell as HTMLElement).getByLabelText(new RegExp(c.note.slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).toBeInTheDocument();
      }
    }
  });
});
