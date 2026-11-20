import { OctagonAlert, Shield, TriangleAlert, type LucideIcon } from 'lucide-react';
import { RISK_RULE, type RiskId } from '@idx/tokens';
import { APPROVAL_RISK } from '#config';
import type { Permission } from '../host/rpc';
import type { GlyphKind } from '../ui';
import { DANGER_RULES } from '@idx/protocol/config-approval-card';
import { describeCommand } from '@idx/protocol/command-steps';
import { assessRisk, DEFAULT_RISK } from './shellRun';
import { str } from './toolSteps';

export type RiskLevel = keyof typeof APPROVAL_RISK;
const ORDER: readonly RiskLevel[] = ['safe', 'caution', 'serious'];

/** ticket 585: the classes of each `APPROVAL_RISK` tone. Serious is the only red; calm is neutral. Written out so Tailwind sees them. */
export const RISK_STYLE = {
  calm: { shell: 'border-border bg-card', head: 'text-foreground', icon: 'text-muted-foreground', reason: 'text-muted-foreground', rail: 'border-border bg-card' },
  warning: { shell: 'border-border bg-card', head: 'text-foreground', icon: 'text-muted-foreground', reason: 'text-muted-foreground', rail: 'border-border bg-card' },
  danger: { shell: 'border-2 border-error bg-error-surface', head: 'text-error-foreground font-semibold', icon: 'text-error-foreground', reason: 'text-error-foreground font-medium', rail: 'border-2 border-error bg-error-surface' },
} as const satisfies Record<(typeof APPROVAL_RISK)[RiskLevel]['tone'], Record<string, string>>;

const RISK_ICON: Record<(typeof RISK_RULE)[RiskId]['icon'], LucideIcon> = { shield: Shield, triangle: TriangleAlert, octagon: OctagonAlert };
const RISK_OF_LEVEL: Record<RiskLevel, RiskId> = { safe: 'low', caution: 'medium', serious: 'high' };

export const riskIcon = (level: RiskLevel): LucideIcon => RISK_ICON[RISK_RULE[RISK_OF_LEVEL[level]].icon];
export const riskStyle = (level: RiskLevel) => RISK_STYLE[APPROVAL_RISK[level].tone];
/** A request with no verdict (an older host, a question) looks like CAUTION: the look it always had. */
export const levelOf = (p: Pick<Permission, 'risk'>): RiskLevel => p.risk?.level ?? 'caution';

/** The most serious level among requests that carry a verdict, or null when none does (then nothing changes). */
export function worstRisk(ps: readonly Pick<Permission, 'risk'>[] | undefined): RiskLevel | null {
  let best = -1;
  for (const p of ps ?? []) if (p.risk) best = Math.max(best, ORDER.indexOf(p.risk.level));
  return best < 0 ? null : (ORDER[best] ?? null);
}

/** The status glyph of a chat that waits on a request of this level. */
export const glyphOfRisk = (level: RiskLevel): GlyphKind => APPROVAL_RISK[level].glyph;

/** ticket 660: red is only for a request that deletes or can spend money (by its steps, or the judge's rule for other tools). */
export function permissionDanger(permission: Pick<Permission, 'tool' | 'input' | 'risk'>): boolean {
  const command = permission.tool === 'Bash' ? str(permission.input, 'command') : null;
  if (command) return describeCommand(command).danger;
  const rule = permission.risk?.ruleId;
  if (!rule) return false;
  if (DANGER_RULES.ids.includes(rule)) return true;
  return rule === 'mcp.serious' && DANGER_RULES.mcpName.test(permission.tool);
}

const IRREVERSIBLE = new Set(['reset-hard', 'push-force', 'mkfs', 'dd']);

/** A shell the person cannot undo (hard reset, force push, format). Allow is never the filled button, even if a judge said caution. */
export function commandIrreversible(command: string | null): boolean {
  if (!command) return false;
  return assessRisk(command, '/', DEFAULT_RISK).ids.some((id) => IRREVERSIBLE.has(id));
}

/**
 * ticket 916: serious = the judge says so, Bypass held the line, or there is no verdict and the command deletes or spends. Safe and
 * caution requests keep the everyday Allow (a delete the judge graded caution, such as one file in the project, is not slowed).
 */
export function isSeriousRequest(permission: Pick<Permission, 'risk' | 'held' | 'tool' | 'input'>, danger: boolean): boolean {
  const command = permission.tool === 'Bash' ? str(permission.input, 'command') : null;
  return permission.risk?.level === 'serious' || !!permission.held || commandIrreversible(command) || (!permission.risk && danger);
}
