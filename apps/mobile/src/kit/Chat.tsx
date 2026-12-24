import type { ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
import { HIT, SPACE, useTheme } from '../theme';
import { Icon, type IconName } from './base';
import { Press } from './Press';
import { PressMenu, heldOnly, menuAccess, type MenuItem } from './ContextMenu';

/**
 * Phone v2 chat part (spec MOBILE-V2-SPEC 3.3): the round control of the message box, with a 44 pt target.
 */
const ROUND_PT = HIT;
const SLOP = (HIT - ROUND_PT) / 2;

export type RoundTone = 'quiet' | 'accent' | 'hot';

/**
 * A round 32 pt control with a 44 pt touch area: attach and mic are `quiet`, Send and Done are `accent`, a recording mic is `hot`.
 * With `menu` a tap opens the system menu (attach); with `holdMenu` a tap presses and a long press opens it (Send, while the agent works).
 */
export function RoundButton({ icon, label, onPress, testID, tone = 'quiet', disabled, size = SPACE.lg + SPACE.xs, menu, holdMenu, menuTitle, ...rest }: {
  icon: IconName; label: string; onPress?: () => void; testID: string; tone?: RoundTone; disabled?: boolean; size?: number;
  menu?: readonly MenuItem[] | undefined; holdMenu?: readonly MenuItem[] | undefined; menuTitle?: string | undefined;
} & Omit<ComponentProps<typeof Press>, 'children' | 'style' | 'testID' | 'onPress' | 'label' | 'disabled'>) {
  const { c } = useTheme();
  // IDX-1113 look pass: round glass buttons (white 8%); Send is the ink one.
  const fill = tone === 'accent' ? c.accent : tone === 'hot' ? c['danger-surface'] : c.fill;
  const ink = tone === 'accent' ? c['on-accent'] : tone === 'hot' ? c['danger-text'] : c['ink-2'];
  const face = [st.round, { backgroundColor: fill, opacity: disabled ? 0.38 : 1 }];
  const drawn = <Icon name={icon} color={ink} size={size} />;
  if (menu) {
    return (
      <PressMenu items={menu} testID={`${testID}-menu`} title={menuTitle}>
        <View testID={testID} accessible accessibilityRole="button" accessibilityLabel={label} style={face}>{drawn}</View>
      </PressMenu>
    );
  }
  const held = holdMenu && holdMenu.length > 0 ? holdMenu : undefined;
  const button = (
    <Press {...rest} {...(held ? { onLongPress: heldOnly, ...menuAccess(held) } : {})} label={label} onPress={onPress ?? heldOnly} testID={testID} disabled={disabled} hitSlop={SLOP} style={face}>
      {drawn}
    </Press>
  );
  return held ? <PressMenu items={held} longPress testID={`${testID}-menu`} title={menuTitle}>{button}</PressMenu> : button;
}

const st = StyleSheet.create({
  round: { width: ROUND_PT, height: ROUND_PT, borderRadius: ROUND_PT / 2, alignItems: 'center', justifyContent: 'center' },
});
