import { useState, type ReactNode } from 'react';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import { MenuView, type MenuAction } from '@react-native-menu/menu';
import { HIT, SPACE, TYPE, useTheme } from '../theme';
import { T } from './base';

export interface MenuItem { id: string; title: string; onPress: () => void }

/**
 * IDX-1185 PH-30: a system context menu. Jest renders each action as a button (`menu-<id>`) after a long press,
 * because the native menu is not in the test renderer.
 */
export function ContextMenu({ items, children, testID, triggerTestID, style }: { items: readonly MenuItem[]; children: ReactNode; testID?: string; triggerTestID?: string; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  if (items.length === 0) return <Pressable testID={triggerTestID} style={style}>{children}</Pressable>;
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
        shouldOpenOnLongPress
      >
        <Pressable testID={triggerTestID} style={style} delayLongPress={400} onLongPress={() => setOpen(true)}>{children}</Pressable>
      </MenuView>
      {open ? (
        <View>
          {items.map((item) => (
            <Pressable key={item.id} accessibilityRole="button" onPress={() => run(item.id)} testID={`menu-${item.id}`} style={{ minHeight: HIT, justifyContent: 'center', paddingVertical: SPACE.sm }}>
              <T style={[TYPE.body, { color: c.foreground }]}>{item.title}</T>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}
