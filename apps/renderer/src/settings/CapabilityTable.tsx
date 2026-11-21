import { AGENT_FEATURES, CLI_FEATURES, agentFeatureMatrix, type AgentFeatureState } from '#config';
import { Table, Td, Th, Tooltip, Tr } from '../ui';
import { cn } from '../lib/cn';

/** How each state reads: a plain word, quiet for "No" so the table is not a wall of warnings. */
const TONE: Record<AgentFeatureState, string> = { yes: 'text-foreground', app: 'text-foreground', no: 'text-muted-foreground' };

/**
 * One table of what each agent can do in a chat, read from the same tables the chat runs on (config-capabilities). Each cell is a
 * plain word; its reason is on hover and focus and is the cell's accessible description, so every "No" and "By the app" says why.
 */
export function CapabilityTable() {
  const rows = agentFeatureMatrix();
  return (
    <div data-testid="capability-table" className="flex flex-col gap-2">
      <p className="type-meta text-muted-foreground">{AGENT_FEATURES.intro}</p>
      <Table label={AGENT_FEATURES.title}>
        <thead>
          <tr>
            <Th sticky>{''}</Th>
            {CLI_FEATURES.clis.map((a) => <Th key={a}>{CLI_FEATURES.names[a]}</Th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <Tr key={r.id} data-capability={r.id}>
              <Td sticky className="whitespace-nowrap text-foreground">{r.label}</Td>
              {CLI_FEATURES.clis.map((a) => {
                const c = r.cells[a];
                const word = AGENT_FEATURES.states[c.state];
                return (
                  <Td key={a} data-agent={a} data-state={c.state}>
                    <Tooltip label={c.note}>
                      <span tabIndex={0} aria-label={`${CLI_FEATURES.names[a]}, ${r.label}: ${word}. ${c.note}`} className={cn('whitespace-nowrap rounded-sm focus-ring', TONE[c.state])}>{word}</span>
                    </Tooltip>
                  </Td>
                );
              })}
            </Tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}
