import { permissionModeInfo, permissionModeDescription, GLOSSARY, type PermissionModeId } from '#config';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { useHostSettings } from '../settings/row';
import { modeIcon } from '../composer/modeIcons';
import { cn } from '../lib/cn';
import { Tooltip } from '../ui';
import { modeClass } from '../ui/ModeGlyph';

/** ticket 1171: the header shows the mode only from this step up (Auto 3, Bypass 4); the quiet modes (steps 0-2) are in the message box only. */
export const MODE_CHIP_MIN_STEP = 3;

/**
 * ticket 1171: the chat header's mode chip. The chat header (`chat/SessionHeader.tsx`) is mounted by wave 2 lane C (hand-off H2), not here:
 * this file only exports the piece. It draws nothing for a quiet mode, so the mount is `<ModeChip mode={session.permissionMode} />`.
 * Bypass is red text and the shield icon on a quiet fill. The bars are not repeated beside the word.
 */
export function ModeChip({ mode, className }: { mode: PermissionModeId | string | null | undefined; className?: string | undefined }) {
  const held = useHostSettings().data?.approvalBypassHeld ?? BYPASS_HELD.defaultHeld;
  if (!mode) return null;
  const info = permissionModeInfo(mode as PermissionModeId);
  if (info.step < MODE_CHIP_MIN_STEP) return null;
  const Icon = modeIcon(info.icon);
  const description = info.id === 'bypass' ? permissionModeDescription('bypass', 'claude', held) : info.description;
  const hint = `Permission mode: ${info.label}. ${description}`;
  return (
    <Tooltip label={hint} className="shrink-0">
      <span data-testid="mode-chip" data-mode={info.id} role="img" aria-label={hint}
        className={cn('inline-flex h-badge shrink-0 items-center gap-1 rounded-sm px-1.5 text-xs font-medium', info.dangerous ? modeClass(info.id, 'chip') : 'bg-overlay-hover text-muted-foreground', className)}>
        <Icon aria-hidden className="size-icon-status" />{GLOSSARY.chip.mode(info.label, info.id)}
      </span>
    </Tooltip>
  );
}
