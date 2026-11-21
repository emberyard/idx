import { AGENT_FEATURES, CLI_FEATURES, agentFeatureMatrix, type AgentFeatureState } from '#config';
import { Table, Td, Th, Tooltip, Tr } from '../ui';
import { cn } from '../lib/cn';
import { useClaudeDefaults } from '../store/claudeDefaults';

/** How each state reads: a plain word; "No" is quieter so the table is not a wall of warnings. */
const TONE: Record<AgentFeatureState, string> = { yes: 'text-foreground', app: 'text-foreground', no: 'text-muted-foreground' };

/**
 * One table of what each agent can do in a chat, read from the same tables the chat runs on (config-capabilities). One row per agent,
 * one column per capability, so it fits a settings page. Each cell is a plain word; its reason is on hover and focus and in the cell's
 * accessible name, so every "No" and "By the app" says why.
 */
export function CapabilityTable() {
  const rows = agentFeatureMatrix();
  const claudeAllowRules = useClaudeDefaults((d) => d.defaults?.allowRuleCount ?? 0);
  return (
    <div data-testid="capability-table" className="flex flex-col gap-2">
      <p className="type-meta text-muted-foreground">{AGENT_FEATURES.intro}</p>
      <Table label={AGENT_FEATURES.title}>
        <thead>
          <tr>
            <Th sticky>{AGENT_FEATURES.agentColumn}</Th>
            {rows.map((r) => <Th key={r.id} className="py-2 align-bottom">{r.label}</Th>)}
          </tr>
        </thead>
        <tbody>
          {CLI_FEATURES.clis.map((a) => (
            <Tr key={a} data-agent-row={a}>
              <Td sticky className="whitespace-nowrap font-medium text-foreground">{CLI_FEATURES.names[a]}</Td>
              {rows.map((r) => {
                const base = r.cells[a];
                // The person's own Claude allow rules: how many, said plainly (never the rules).
                const c = a === 'claude' && r.id === 'askFirst' && claudeAllowRules > 0 ? { ...base, note: `${base.note} ${AGENT_FEATURES.copy.claudeAllowRules(claudeAllowRules)}` } : base;
                const word = AGENT_FEATURES.states[c.state];
                return (
                  <Td key={r.id} data-capability={r.id} data-agent={a} data-state={c.state}>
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
