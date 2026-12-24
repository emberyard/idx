import { useState } from 'react';
import { PixelRatio, StyleSheet, View } from 'react-native';
import { planActions } from '@idx/phone-core';
import { REVIEW } from '@idx/protocol/config-review';
import { MAX_SCALE, SPACE } from '../theme';
import { Button, type ButtonVariant } from './Button';
import { PressMenu } from './ContextMenu';

export interface RowAction {
  id: string;
  label: string;
  onPress: () => void;
  testID: string;
  variant?: ButtonVariant;
  disabled?: boolean;
  primary?: boolean;
  accessibilityLabel?: string;
}

/**
 * Decisions for one card. The plan wraps labels that do not fit, and moves a label that cannot wrap onto the menu.
 * Nothing in the row is drawn on one clipped line.
 */
export function ActionRow({ actions, testID }: { actions: readonly RowAction[]; testID: string }) {
  const [width, setWidth] = useState(0);
  const plan = planActions(actions.map((a) => ({ id: a.id, label: a.label, ...(a.primary ? { primary: true } : {}) })), width || 375, Math.min(PixelRatio.getFontScale(), MAX_SCALE));
  const byId = new Map(actions.map((a) => [a.id, a]));
  const menu = plan.menu.map((id) => byId.get(id)!).filter(Boolean);
  return (
    <View testID={testID} onLayout={(e) => { const w = Math.round(e.nativeEvent.layout.width); if (w > 0 && w !== width) setWidth(w); }} style={st.wrap}>
      {plan.rows.map((row) => (
        <View key={row.join('+')} style={st.row}>
          {row.map((id) => {
            const a = byId.get(id)!;
            return (
              <Button key={id} size="big" variant={a.variant ?? (a.primary ? 'primary' : 'secondary')} label={a.label} testID={a.testID}
                {...(a.disabled ? { disabled: true } : {})} onPress={a.onPress} {...(a.accessibilityLabel ? { accessibilityLabel: a.accessibilityLabel } : {})} style={row.length === 1 ? st.single : st.share} />
            );
          })}
        </View>
      ))}
      {menu.length > 0 ? (
        <PressMenu testID={`${testID}-menu`} items={menu.map((a) => ({ id: a.id, title: a.label, onPress: a.onPress }))} style={st.full}>
          {/* The touch belongs to the menu around it: the button only draws. */}
          <View testID={`${testID}-more`} accessible accessibilityRole="button" accessibilityLabel={REVIEW.copy.card.moreActions} accessibilityHint={REVIEW.copy.card.moreActionsHint}>
            <View pointerEvents="none"><Button size="big" variant="secondary" label={REVIEW.copy.card.moreActions} testID={`${testID}-more-label`} onPress={() => undefined} style={st.full} /></View>
          </View>
        </PressMenu>
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { gap: SPACE.md, alignSelf: 'stretch' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.md, alignSelf: 'stretch' },
  full: { alignSelf: 'stretch' },
  single: { flexBasis: '100%', flexGrow: 1 },
  share: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: '48%' },
});
