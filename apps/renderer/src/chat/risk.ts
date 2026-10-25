import { ShieldAlert, ShieldCheck, OctagonAlert, type LucideIcon } from 'lucide-react';
import { APPROVAL_RISK } from '#config';
import type { Permission } from '../host/rpc';
import type { GlyphKind } from '../ui';

export type RiskLevel = keyof typeof APPROVAL_RISK;
const ORDER: readonly RiskLevel[] = ['safe', 'caution', 'serious'];

/** ticket 585: the classes of each `APPROVAL_RISK` tone. Serious is the only red; calm is neutral. Written out so Tailwind sees them. */
export const RISK_STYLE = {
  calm: { shell: 'border-border bg-card', head: 'text-foreground', icon: 'text-muted-foreground', reason: 'text-muted-foreground', rail: 'border-border bg-card' },
  warning: { shell: 'border-warning-border bg-warning-surface', head: 'text-warning-foreground', icon: 'text-warning-foreground', reason: 'text-warning-foreground', rail: 'border-warning-border bg-warning-surface' },
  danger: { shell: 'border-2 border-error bg-error-surface', head: 'text-error-foreground font-semibold', icon: 'text-error-foreground', reason: 'text-error-foreground font-medium', rail: 'border-2 border-error bg-error-surface' },
} as const satisfies Record<(typeof APPROVAL_RISK)[RiskLevel]['tone'], Record<string, string>>;

const ICONS: Record<(typeof APPROVAL_RISK)[RiskLevel]['icon'], LucideIcon> = { 'shield-check': ShieldCheck, 'shield-alert': ShieldAlert, 'octagon-alert': OctagonAlert };

export const riskIcon = (level: RiskLevel): LucideIcon => ICONS[APPROVAL_RISK[level].icon] ?? ShieldAlert;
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
