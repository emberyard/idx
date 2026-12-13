import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { tapHaptic } from '../haptic';
import { HAIRLINE, MEDIUM, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Icon, T, type IconName } from './base';
import { Sheet } from './Sheet';
import { useProbe } from '../probe';
import { BrandMark } from '../BrandMark';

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
  /** Red words (a remove). The confirm that follows is the caller's. */
  destructive?: boolean;
  disabled?: boolean;
  /** Defaults to `menu-<id>`. */
  testID?: string;
}

/** One menu row: 52 pt (44 pt minimum target), icon, title (and detail), a check when it is the current choice. */
export function MenuRow({ item, first, onPick }: { item: MenuItem; first: boolean; onPick: (id: string) => void }) {
  const { c } = useTheme();
  const ink = item.destructive ? c['danger-text'] : c['foreground-strong'];
  const probe = useProbe('target', item.testID ?? `menu-${item.id}`, item.title, { row: true, danger: !!item.destructive });
  return (
    <Pressable ref={probe} accessibilityRole="button" accessibilityLabel={item.detail ? `${item.title}, ${item.detail}` : item.title}
      accessibilityState={{ selected: !!item.selected, disabled: !!item.disabled }} disabled={item.disabled}
      onPress={() => onPick(item.id)} testID={item.testID ?? `menu-${item.id}`}
      style={({ pressed }) => [st.row, pressed ? { backgroundColor: c.hover } : null, item.disabled ? st.off : null]}>
      {!first ? <View style={[st.line, { backgroundColor: c.separator }, item.icon ? st.lineInset : null]} /> : null}
      {item.icon ? <Icon name={item.icon} color={item.destructive ? c['danger-text'] : c.foreground} size={SPACE.lg + SPACE.xs} /> : null}
      {item.mark ? <BrandMark id={item.mark} size={16} mono={c['muted-foreground']} {...(item.markLabel ? { label: item.markLabel } : {})} /> : null}
      <View style={st.text}>
        <T style={[TYPE.body, MEDIUM, { color: ink }]} numberOfLines={2}>{item.title}</T>
        {item.detail ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} numberOfLines={3}>{item.detail}</T> : null}
      </View>
      {item.selected ? <Icon name="check" color={c.accent} size={SPACE.lg} /> : null}
    </Pressable>
  );
}

/**
 * The one menu on the phone: a bottom sheet at the medium detent (it hugs a short list; a long one grows to large), a title, then the
 * choices as rows in one raised group. Row actions, the model and mode pickers and the More menus all use it, so a menu always looks,
 * moves and reads the same. Picking a row closes the sheet first, then runs the action.
 */
export function MenuSheet({ visible, onClose, title, items, testID, footer, children }: {
  visible: boolean; onClose: () => void; title?: string; items: readonly MenuItem[]; testID: string;
  /** A note under the list (what Bypass means). */
  footer?: ReactNode;
  /** Content above the rows (a confirm that replaces the list). */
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
    <Sheet visible={visible} onClose={onClose} detent="medium" testID={testID} {...(title ? { label: title } : {})}>
      {title ? <T style={[TYPE.headline, st.title, { color: c['foreground-strong'] }]} accessibilityRole="header" numberOfLines={2}>{title}</T> : null}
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

/**
 * IDX-1113: the long-press target of a `manual` ContextMenu: it wraps one piece of text (a paragraph, a list, a heading) and calls `onMenu`. Never wrap a
 * table or a code block in it: a long-press Pressable around a sideways scroll swallowed the scroll.
 */
export function MenuArea({ onMenu, children, testID = 'msg-agent-text' }: { onMenu: () => void; children: ReactNode; testID?: string }) {
  return (
    <Pressable testID={testID} delayLongPress={400} onLongPress={onMenu} accessibilityActions={[{ name: 'longpress' }]} onAccessibilityAction={onMenu}>
      {children}
    </Pressable>
  );
}

/**
 * A menu on a press target. `longPress` (a chat row, a message) or `tap` (a visible More button) opens the menu sheet. Tests press the
 * rows by `menu-<id>` after the long press, the same as before.
 */
export function ContextMenu({ items, children, testID, triggerTestID, style, opensOn = 'longPress', accessibilityHint, title }: {
  items: readonly MenuItem[]; children: ReactNode | ((open: () => void) => ReactNode); testID?: string; triggerTestID?: string; style?: StyleProp<ViewStyle>;
  /** `tap`: a visible menu button (More). `longPress`: a message row that also taps for other things. `manual` (IDX-1113): the children get `open` and wrap only what should open the menu, so a table or a code block inside the row keeps its own touches (a long-press Pressable around the whole row swallowed the sideways scroll of a table). */
  opensOn?: 'tap' | 'longPress' | 'manual'; accessibilityHint?: string; title?: string;
}) {
  const [open, setOpen] = useState(false);
  const tap = opensOn === 'tap';
  const show = () => { tapHaptic(); setOpen(true); };
  const body = typeof children === 'function' ? children(show) : children;
  if (items.length === 0) return <Pressable testID={triggerTestID} style={style}>{body}</Pressable>;
  // VoiceOver: every menu choice is also a custom action on the target, so nothing needs the long press.
  const actions = items.map((item) => ({ name: item.id, label: item.title }));
  const onAction = (e: { nativeEvent: { actionName: string } }) => {
    if (e.nativeEvent.actionName === 'longpress') { show(); return; }
    items.find((item) => item.id === e.nativeEvent.actionName)?.onPress();
  };
  if (opensOn === 'manual') {
    return (
      <View testID={testID ?? triggerTestID} style={style}>
        {body}
        <MenuSheet visible={open} onClose={() => setOpen(false)} items={items} testID={`${testID ?? triggerTestID ?? 'menu'}-sheet`} {...(title ? { title } : {})} />
      </View>
    );
  }
  return (
    <View testID={testID}>
      {tap ? (
        typeof children === 'function'
          ? <View testID={triggerTestID} style={style}>{body}</View>
          : <Pressable testID={triggerTestID} style={({ pressed }) => [style, pressed ? { opacity: 0.6 } : null]} onPress={show} accessibilityRole="button" {...(accessibilityHint ? { accessibilityHint } : {})}>{body}</Pressable>
      ) : (
        <Pressable testID={triggerTestID} style={style} delayLongPress={400} onLongPress={show} {...(accessibilityHint ? { accessibilityHint } : {})}
          accessibilityActions={[{ name: 'longpress' }, ...actions]} onAccessibilityAction={onAction}>{body}</Pressable>
      )}
      <MenuSheet visible={open} onClose={() => setOpen(false)} items={items} testID={`${testID ?? triggerTestID ?? 'menu'}-sheet`} {...(title ? { title } : {})} />
    </View>
  );
}

const st = StyleSheet.create({
  title: { paddingHorizontal: SPACE.xs },
  group: { borderRadius: RADIUS.card, borderWidth: HAIRLINE, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: SPACE.xxl + SPACE.lg + SPACE.xs, paddingVertical: SPACE.sm, paddingHorizontal: SPACE.lg },
  line: { position: 'absolute', top: 0, left: SPACE.lg, right: 0, height: HAIRLINE },
  lineInset: { left: SPACE.lg + SPACE.lg + SPACE.xs + SPACE.md },
  text: { flex: 1, gap: SPACE.xs / 2 },
  off: { opacity: 0.38 },
});
