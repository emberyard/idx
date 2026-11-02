import { MODE_JUDGE, type PermissionModeInfo } from '#config';
import { FilePen, ListChecks, Scale, Shield, ShieldQuestion, ShieldX, Sparkles, type LucideIcon } from 'lucide-react';

/** Glyphs named by the mode table. A missing name falls back to a shield. */
const ICONS: Record<PermissionModeInfo['icon'] | typeof MODE_JUDGE.icon, LucideIcon> = {
  'shield-question': ShieldQuestion,
  'file-pen': FilePen,
  sparkles: Sparkles,
  'shield-x': ShieldX,
  'list-checks': ListChecks,
  shield: Shield,
  scale: Scale,
};

export function modeIcon(name: PermissionModeInfo['icon'] | typeof MODE_JUDGE.icon): LucideIcon {
  return ICONS[name] ?? Shield;
}
