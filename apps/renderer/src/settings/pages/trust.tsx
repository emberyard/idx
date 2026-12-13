import { AGENT_FEATURES, MODE_MENU } from '#config';
import { useClaudeDefaults } from '../../store/claudeDefaults';
import { ApprovalRows } from '../ApprovalSettings';
import { BypassKinds } from '../BypassKinds';
import { FilesChanged } from '../OtherFiles';
import { AutomationGuardRow } from '../Permissions';
import { RunShellSettings } from '../RunShellSettings';
import { useEffect, useState } from 'react';
import { AdvancedFold, ListToggleRow, Section, Sections, SettingRow, SwitchRow } from '../row';
import { useSettingReveal } from '../reveal';
import { advancedCount } from './count';
import { AllowRules, TrustLevelRow } from '../TrustSettings';

/**
 * Safety (ticket 1165; ticket 1680: four rows, each list opens in place): New chats start in · When I'm away · Run commands from chat · What still asks me,
 * then Advanced: Always allowed · Files changed · Mac apps · what left the mode menu. Wave 4 changed how rows are laid out and grouped, never what they do: no default,
 * stored value or write changed. The email rows are on Notifications and the Mac permissions on Data and about.
 */
const LISTS = {
  away: { label: 'When I’m away', help: 'Whether a safe request is allowed, a question answered and a cautious request allowed while no window is in front.', keys: ['approvalTimeoutSec', 'approvalAwayMinutes', 'approvalCautionWhenAway'] },
  shell: { label: 'Run commands from chat', help: 'The ! in the message box, and the Run and Paste buttons on a command in an answer.', keys: ['shellMode', 'runShellEnabled', 'runShellConfirmAll', 'runShellOff', 'runShellCustom'] },
  held: { label: 'What still asks me', help: 'What a chat that runs without asking still stops for: spending, secrets, publishing and the like.', keys: ['approvalBypassHeld', 'approvalBypassAllowed'] },
} as const;
type ListId = keyof typeof LISTS;
const ALL_KEYS: readonly string[] = Object.values(LISTS).flatMap((l) => l.keys);

export function Trust() {
  const allowRules = useClaudeDefaults((d) => d.defaults?.allowRuleCount ?? 0);
  const [open, setOpen] = useState<ListId | null>(null);
  const target = useSettingReveal((s) => s.target?.key);
  useEffect(() => {
    if (target === undefined || !ALL_KEYS.includes(target)) return;
    const hit = (Object.keys(LISTS) as ListId[]).find((id) => (LISTS[id].keys as readonly string[]).includes(target));
    if (hit) setOpen(hit);
  }, [target]);
  const toggle = (id: ListId) => setOpen(open === id ? null : id);
  return (
    <Sections>
      <Section name="New chats start in" heading={false}>
        <TrustLevelRow />
        {(Object.keys(LISTS) as ListId[]).map((id) => <ListToggleRow key={id} name={id} label={LISTS[id].label} help={LISTS[id].help} open={open === id} onToggle={() => toggle(id)} />)}
      </Section>
      {open === 'away' ? <ApprovalRows /> : null}
      {open === 'shell' ? <RunShellSettings bang /> : null}
      {open === 'held' ? <BypassKinds /> : null}
      <AdvancedFold count={advancedCount('permissions') + (allowRules > 0 ? 1 : 0)}>
        <AllowRules />
        <FilesChanged />
        <Section name="Agents on this Mac"><AutomationGuardRow /></Section>
        <Section name={MODE_MENU.advancedSection} heading={false}>
          <SwitchRow k="moreModesInMenu" />
          <ClaudeAllowRulesRow />
        </Section>
      </AdvancedFold>
    </Sections>
  );
}

/** ticket 1406: the Claude allow-rules fact that used to sit at the foot of the mode menu. Nothing when there are none. */
function ClaudeAllowRulesRow() {
  const n = useClaudeDefaults((d) => d.defaults?.allowRuleCount ?? 0);
  if (n === 0) return null;
  return <SettingRow label={AGENT_FEATURES.copy.claudeAllowRules(n)} help={AGENT_FEATURES.copy.claudeAllowRulesHelp}>{null}</SettingRow>;
}
