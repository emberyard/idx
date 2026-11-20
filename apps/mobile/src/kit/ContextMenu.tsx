import { useState, type ReactNode } from 'react';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import { MenuView, type MenuAction } from '@react-native-menu/menu';
import { SPACE, TYPE, useTheme } from '../theme';
import { T } from './base';

export interface MenuItem { id: string; title: string; onPress: () => void }

/**
 * IDX-1185 PH-30: a system context menu. Jest renders each action as a button (`menu-<id>`) after a long press,
 * because the native menu is not in the test renderer.
 */
export function ContextMenu({ items, children, testID, triggerTestID, style, opensOn = 'longPress', accessibilityHint }: {
  items: readonly MenuItem[]; children: ReactNode | ((open: () => void) => ReactNode); testID?: string; triggerTestID?: string; style?: StyleProp<ViewStyle>;
  /** `tap`: a visible menu button (More). `longPress`: a message row that also taps for other things. */
  opensOn?: 'tap' | 'longPress'; accessibilityHint?: string;
}) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const tap = opensOn === 'tap';
  const body = typeof children === 'function' ? children(() => setOpen(true)) : children;
  if (items.length === 0) return <Pressable testID={triggerTestID} style={style}>{body}</Pressable>;
  const actions: MenuAction[] = items.map((item) => ({ id: item.id, title: item.title }));
  const run = (id: string) => {
    setOpen(false);
    items.find((item) => item.id === id)?.onPress();
  };
  return (
    <View testID={testID}>
      <MenuView
        actions={actions}
        onPressAction={({ nativeEvent }) => run(nativeEvent.event)}
        shouldOpenOnLongPress={!tap}
      >
        {tap ? (
          <View testID={triggerTestID} style={style}>{body}</View>
        ) : (
          <Pressable testID={triggerTestID} style={style} delayLongPress={400} onLongPress={() => setOpen(true)}>{body}</Pressable>
        )}
      </MenuView>
      {open ? (
        <View>
          {items.map((item) => (
            <Pressable key={item.id} accessibilityRole="button" onPress={() => run(item.id)} testID={`menu-${item.id}`} style={{ minHeight: 44, justifyContent: 'center', paddingVertical: SPACE.sm }}>
              <T style={[TYPE.body, { color: c.foreground }]}>{item.title}</T>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}
