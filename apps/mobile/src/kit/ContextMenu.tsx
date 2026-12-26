import { type ReactNode } from 'react';
import { ActionSheetIOS, Alert, Platform, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { MenuView, type MenuAction } from '@react-native-menu/menu';
import { tapHaptic } from '../haptic';
import { HAIRLINE, MEDIUM, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Icon, T, type IconName } from './base';
import { SF_SYMBOL } from './symbols';
import { Sheet } from './Sheet';
import { Loader } from './Surfaces';
import { useProbe } from '../probe';
import { BrandMark } from '../BrandMark';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';

export interface MenuItem {
  id: string; title: string; onPress: () => void;
  /** The SF Symbol at the start of the row. */
  icon?: IconName;
  /** IDX-1677: a company mark (a `BrandIconId`) at the start of the row, drawn in the muted ink; `markLabel` is what VoiceOver hears for it. */
  mark?: string;
  markLabel?: string;
  /** A one-line explanation under the title (a mode's meaning). */
  detail?: string;
  /** The current choice: a check at the end, and "selected" for VoiceOver. */
  selected?: boolean;
  /** Picked and on its way: a small turning ring where the check goes. Sheet rows only. */
  busy?: boolean;
  /** Red words (a remove). The confirm that follows is the caller's. */
  destructive?: boolean;
  /** Amber words: a choice to be careful with (Run without asking). Sheet rows only. */
  warn?: boolean;
  disabled?: boolean;
  /** Defaults to `menu-<id>`. */
  testID?: string;
}

/** One menu row: 52 pt (44 pt minimum target), icon, title (and detail), a check when it is the current choice. */
export function MenuRow({ item, first, onPick }: { item: MenuItem; first: boolean; onPick: (id: string) => void }) {
  const { c } = useTheme();
  const ink = item.destructive ? c['danger-text'] : item.warn ? c['attn-text'] : c['foreground-strong'];
  const probe = useProbe('target', item.testID ?? `menu-${item.id}`, item.title, { row: true, danger: !!item.destructive });
  return (
    <Pressable ref={probe} accessibilityRole="button" accessibilityLabel={item.detail ? `${item.title}, ${item.detail}` : item.title}
      accessibilityState={{ selected: !!item.selected, disabled: !!item.disabled, busy: !!item.busy }} disabled={item.disabled}
      onPress={() => onPick(item.id)} testID={item.testID ?? `menu-${item.id}`}
      style={({ pressed }) => [st.row, pressed ? { backgroundColor: c.hover } : null, item.disabled ? st.off : null]}>
      {!first ? <View style={[st.line, { backgroundColor: c.separator }, item.icon ? st.lineInset : null]} /> : null}
      {item.icon ? <Icon name={item.icon} color={item.destructive ? c['danger-text'] : item.warn ? c['attn-text'] : c.foreground} size={SPACE.lg + SPACE.xs} /> : null}
      {item.mark ? <BrandMark id={item.mark} size={16} mono={c['muted-foreground']} {...(item.markLabel ? { label: item.markLabel } : {})} /> : null}
      <View style={st.text}>
        <T style={[TYPE.body, MEDIUM, { color: ink }]} numberOfLines={2}>{item.title}</T>
        {item.detail ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} numberOfLines={3}>{item.detail}</T> : null}
      </View>
      {item.busy ? <Loader size="tiny" /> : item.selected ? <Icon name="check" color={c.accent} size={SPACE.lg} /> : null}
    </Pressable>
  );
}

/**
 * A long picker (a project, a model, a mode): a bottom sheet with its title, then the choices as selectable rows in one raised group, a check on
 * the current one. Picking a row closes the sheet first, then runs the action. A list of commands is never a sheet: see `PressMenu`.
 */
export function MenuSheet({ visible, onClose, title, items, testID, footer, children }: {
  visible: boolean; onClose: () => void; title: string; items: readonly MenuItem[]; testID: string;
  /** A note under the list (what Bypass means). */
  footer?: ReactNode;
  /** Content above the rows (a search field). */
  children?: ReactNode;
}) {
  const { c } = useTheme();
  // Nothing is mounted while closed: a long list of rows does not carry one hidden sheet each.
  if (!visible) return null;
  const pick = (id: string) => {
    const item = items.find((x) => x.id === id);
    if (!item || item.disabled) return;
    tapHaptic();
    onClose();
    item.onPress();
  };
  return (
    <Sheet visible={visible} onClose={onClose} detent="medium" testID={testID} title={title}>
      {children}
      {items.length > 0 ? (
        <View style={[st.group, { backgroundColor: c.raised, borderColor: c.separator }]} testID={`${testID}-items`}>
          {items.map((item, i) => <MenuRow key={item.id} item={item} first={i === 0} onPick={pick} />)}
        </View>
      ) : null}
      {footer}
    </Sheet>
  );
}

/** The system menu's entries for these items. Pure, so a test can read it without a native view. */
export function itemActions(items: readonly MenuItem[]): MenuAction[] {
  return items.map((item) => ({
    id: item.id, title: item.title,
    ...(item.detail ? { subtitle: item.detail } : {}),
    ...(item.icon ? { image: SF_SYMBOL[item.icon] } : {}),
    ...(item.selected ? { state: 'on' as const } : {}),
    ...(item.destructive || item.disabled ? { attributes: { ...(item.destructive ? { destructive: true } : {}), ...(item.disabled ? { disabled: true } : {}) } } : {}),
  }));
}

/** A held control still gets this, so the press it sits on does not also fire when the finger lifts. */
export const heldOnly = (): void => undefined;

/** The commands of a target as VoiceOver actions on it, so nothing needs the long press. */
export function menuAccess(items: readonly MenuItem[]) {
  return {
    accessibilityActions: items.map((m) => ({ name: m.id, label: m.title })),
    onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) => { const m = items.find((x) => x.id === e.nativeEvent.actionName); if (m && !m.disabled) m.onPress(); },
  };
}

/*
 * The system's own menu is a native button that takes every touch on what it covers: a control inside it never hears a tap. So it is used two ways
 * only. `PressMenu` wraps something that only draws, and a tap opens it. `HeldMenu` lies empty inside a control, and a long press opens it.
 */
type Slop = { top: number; bottom: number; left: number; right: number };
interface NativeProps { items: readonly MenuItem[]; children: ReactNode; testID: string; title?: string | undefined; longPress?: boolean; style?: StyleProp<ViewStyle>; hitSlop?: Slop | undefined }

function SystemMenu({ items, children, testID, title, longPress, style, hitSlop }: NativeProps) {
  return (
    <MenuView testID={testID} actions={itemActions(items)} shouldOpenOnLongPress={!!longPress} {...(title ? { title } : {})} {...(style ? { style } : {})} {...(hitSlop ? { hitSlop } : {})}
      onPressAction={({ nativeEvent }) => { const item = items.find((x) => x.id === nativeEvent.event); if (!item || item.disabled) return; tapHaptic(); item.onPress(); }}>
      {children}
    </MenuView>
  );
}

/**
 * The commands of a "..." or "+": a tap opens them. The child only draws (nothing in it can be pressed).
 * With no items the child stands as it is (in a `View` when the wrapper carries layout).
 */
export function PressMenu({ items, children, testID, title, style }: Pick<NativeProps, 'items' | 'children' | 'testID' | 'title' | 'style'>) {
  if (items.length === 0) return style ? <View style={style}>{children}</View> : <>{children}</>;
  return <SystemMenu items={items} testID={testID} title={title} style={style}>{children}</SystemMenu>;
}

/**
 * The long-press commands of a control (a row, Send): the LAST child of its `Pressable`, filling it. A tap on it still reaches the control around it.
 * The control sets `onLongPress={heldOnly}` and `menuAccess(items)`; nothing else pressable may lie under this.
 */
export function HeldMenu({ items, testID, title, hitSlop }: Pick<NativeProps, 'items' | 'testID' | 'title' | 'hitSlop'>) {
  if (items.length === 0) return null;
  return (
    <SystemMenu items={items} longPress testID={testID} title={title} style={StyleSheet.absoluteFill} hitSlop={hitSlop}>
      <View style={StyleSheet.absoluteFill} />
    </SystemMenu>
  );
}

/**
 * Commands for text (a paragraph, or a path inside it), where a system menu would take the taps of its links: the system's own action sheet.
 */
export function commandSheet(title: string | undefined, items: readonly Pick<MenuItem, 'id' | 'title' | 'onPress'>[]): void {
  const cancel = PHONE_WEB.copy.chatMenu.cancel;
  tapHaptic();
  if (Platform.OS !== 'ios') { Alert.alert(title ?? '', undefined, [...items.map((i) => ({ text: i.title, onPress: i.onPress })), { text: cancel, style: 'cancel' as const }]); return; }
  ActionSheetIOS.showActionSheetWithOptions({ ...(title ? { title } : {}), options: [...items.map((i) => i.title), cancel], cancelButtonIndex: items.length }, (at) => items[at]?.onPress());
}

/**
 * IDX-1113: the long-press commands of one piece of text (a paragraph, a list, a heading). Never wrap a table or a code block in it: a long press
 * around a sideways scroll swallowed the scroll.
 */
export function MenuArea({ items, children, testID = 'msg-agent-text' }: { items: readonly MenuItem[]; children: ReactNode; testID?: string }) {
  return (
    <Pressable testID={testID} onLongPress={() => commandSheet(undefined, items)} {...menuAccess(items)}>
      {children}
    </Pressable>
  );
}

const st = StyleSheet.create({
  group: { borderRadius: RADIUS.card, borderWidth: HAIRLINE, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: SPACE.xxl + SPACE.lg + SPACE.xs, paddingVertical: SPACE.sm, paddingHorizontal: SPACE.lg },
  line: { position: 'absolute', top: 0, left: SPACE.lg, right: 0, height: HAIRLINE },
  lineInset: { left: SPACE.lg + SPACE.lg + SPACE.xs + SPACE.md },
  text: { flex: 1, gap: SPACE.xs / 2 },
  off: { opacity: 0.38 },
});
