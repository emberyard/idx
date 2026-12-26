import { forwardRef, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, Switch as NativeSwitch, TextInput, View, useWindowDimensions, type StyleProp, type TextInputProps, type TextStyle } from 'react-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import { PHONE_GRID } from '@idx/tokens';
import { CHROME_SCALE, HAIRLINE, HIT, MAX_SCALE, MEDIUM, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { Press } from './Press';
import { Icon, IconTile, T, type IconName } from './base';

/**
 * IDX-1164 (wave 3, lane K5): the native fields on the shared contract: Input, Textarea, SearchField, Field (label, hint, error), Switch and Segmented.
 * The size tables are the manifest. Every field is at least 44 pt, a card fill with a hairline edge, and says what it is for VoiceOver.
 */
export const INPUT_VARIANTS = ['text'] as const;
export const INPUT_SIZES = { regular: HIT } as const;
export const SEARCH_VARIANTS = ['search'] as const;
export const SEARCH_SIZES = { regular: HIT } as const;
export const TEXTAREA_VARIANTS = ['plain', 'code'] as const;
export const TEXTAREA_SIZES = { regular: HIT * 2 } as const;
export const FIELD_VARIANTS = ['default'] as const;
export const SWITCH_VARIANTS = ['switch'] as const;
/** The native switch is 31 pt tall on iOS. */
export const SWITCH_SIZES = { regular: 31 } as const;
export const SEGMENTED_VARIANTS = ['text'] as const;
export const SEGMENTED_SIZES = { regular: 36 } as const;

type FieldProps = Omit<TextInputProps, 'style'> & { testID: string; style?: StyleProp<TextStyle>; invalid?: boolean };

/** One line of text. `invalid` paints the danger edge and says so to VoiceOver. */
export const Input = forwardRef<ComponentRef<typeof TextInput>, FieldProps>(function Input({ style, invalid, testID, ...rest }, ref) {
  const { c } = useTheme();
  const [focus, setFocus] = useState(false);
  return (
    <TextInput ref={ref} testID={testID} maxFontSizeMultiplier={MAX_SCALE} placeholderTextColor={c['subtle-foreground']} accessibilityState={{ disabled: rest.editable === false }}
      onFocus={(e) => { setFocus(true); rest.onFocus?.(e); }} onBlur={(e) => { setFocus(false); rest.onBlur?.(e); }}
      style={[TYPE.body, st.field, { color: c.foreground, backgroundColor: c.card, borderColor: invalid ? c['danger-text'] : focus ? c.accent : c.separator }, rest.editable === false ? st.off : null, style]} {...rest} />
  );
});

/** Several lines. `code` is the monospaced well (a command, a path). */
export const Textarea = forwardRef<ComponentRef<typeof TextInput>, FieldProps & { variant?: (typeof TEXTAREA_VARIANTS)[number] }>(function Textarea({ variant = 'plain', style, invalid, testID, ...rest }, ref) {
  const { c } = useTheme();
  const [focus, setFocus] = useState(false);
  const code = variant === 'code';
  return (
    <TextInput ref={ref} multiline textAlignVertical="top" testID={testID} maxFontSizeMultiplier={MAX_SCALE} placeholderTextColor={code ? c['well-muted'] : c['subtle-foreground']}
      onFocus={(e) => { setFocus(true); rest.onFocus?.(e); }} onBlur={(e) => { setFocus(false); rest.onBlur?.(e); }}
      style={[code ? TYPE.code : TYPE.body, st.field, st.area, code ? { color: c['well-foreground'], backgroundColor: c.well, borderColor: invalid ? c['danger-text'] : focus ? c.accent : c['well-border'] }
        : { color: c.foreground, backgroundColor: c.card, borderColor: invalid ? c['danger-text'] : focus ? c.accent : c.separator }, style]} {...rest} />
  );
});

/** A label above a field, with a hint under it and an error in the danger ink. */
export function Field({ label, hint, error, children, testID }: { label: string; hint?: string | undefined; error?: string | null | undefined; children: ReactNode; testID?: string }) {
  const { c } = useTheme();
  return (
    <View style={st.fieldWrap} testID={testID}>
      <T style={[TYPE.footnote, MEDIUM, { color: c['muted-foreground'] }]}>{label}</T>
      {children}
      {error ? <T style={[TYPE.footnote, { color: c['danger-text'] }]} accessibilityRole="alert">{error}</T> : hint ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{hint}</T> : null}
    </View>
  );
}

/** One search box: 44 pt, a lens, a clear button, and Cancel while it is focused. */
export function SearchField({ value, onChange, placeholder, label, testID, onCancel, open, onOpen }: {
  value: string; onChange: (v: string) => void; placeholder: string; /** What VoiceOver calls it, where the placeholder is one short word. */ label?: string; testID: string; onCancel?: () => void;
  /** The page holds the search open (Cancel stays with the keyboard down, and it can be opened from elsewhere). */ open?: boolean; onOpen?: () => void;
}) {
  const { c, name } = useTheme();
  const [focused, setFocused] = useState(false);
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const large = useWindowDimensions().fontScale >= PHONE_INBOX.stackScale;
  useEffect(() => { if (open) field.current?.focus(); }, [open]);
  const cancel = () => { field.current?.blur(); onCancel?.(); };
  return (
    <View style={st.searchRow}>
      <View style={[st.searchBox, large ? st.searchLarge : null, { backgroundColor: c.fill }]}>
        <Icon name="search" color={c['ink-2']} size={large ? SPACE.xl + SPACE.xs + SPACE.xs / 2 : SPACE.lg + SPACE.xs / 2} />
        <TextInput ref={field} style={[TYPE.body, st.grow, st.searchInput, { color: c['foreground-strong'] }]} value={value} onChangeText={onChange} autoCapitalize="none" autoCorrect={false} keyboardAppearance={name}
          returnKeyType="search" maxFontSizeMultiplier={MAX_SCALE} placeholder={placeholder} placeholderTextColor={c['ink-2']} accessibilityLabel={label ?? placeholder} selectionColor={c.link}
          onFocus={() => { setFocused(true); onOpen?.(); }} onBlur={() => setFocused(false)} testID={testID} />
        {value.length > 0 ? (
          <Pressable accessibilityRole="button" accessibilityLabel={PHONE_V2.copy.search.clearText} onPress={() => onChange('')} testID={`${testID}-clear`}
            style={({ pressed }) => [st.clear, pressed ? { opacity: 0.6 } : null]}>
            <Icon name="x" color={c['ink-2']} size={SPACE.lg} />
          </Pressable>
        ) : null}
      </View>
      {(open ?? focused) && onCancel ? (
        <Press onPress={cancel} testID={`${testID}-cancel`} label={PHONE_V2.copy.search.cancel} hitSlop={0} style={st.cancel}>
          <T style={[TYPE.secondary, { color: c.link }]}>{PHONE_V2.copy.search.cancel}</T>
        </Press>
      ) : null}
    </View>
  );
}

/** A settings switch row. On is a green track with a tick (ticket 2041), so it never reads like off. */
export function Switch({ label, hint, value, onChange, disabled, testID, first, icon, showHint }: {
  label: string; hint?: string; value: boolean; onChange: (next: boolean) => void; disabled?: boolean; testID: string; first?: boolean;
  /** A leading symbol tile (Settings rows). */ icon?: IconName; /** Show the hint as a line under the label (Settings), not only to VoiceOver. */ showHint?: boolean;
}) {
  const { c } = useTheme();
  return (
    <View testID={testID} style={[st.switchRow, { borderTopWidth: first ? 0 : HAIRLINE, borderTopColor: c.separator, opacity: disabled ? 0.38 : 1 }]}>
      {icon ? <IconTile name={icon} color={c.foreground} fill={c.muted} /> : null}
      <View style={st.grow}>
        <T style={[TYPE.rowTitle, { color: c['foreground-strong'] }]}>{label}</T>
        {hint && showHint ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{hint}</T> : null}
      </View>
      <View style={st.noShrink}>
        <NativeSwitch accessibilityLabel={label} accessibilityHint={hint} value={value} onValueChange={onChange} disabled={disabled} trackColor={{ false: c.muted, true: c['ok-text'] }} thumbColor={value ? c.background : c['foreground-strong']} ios_backgroundColor={c.muted} />
        {value ? <View style={st.tick} pointerEvents="none"><Icon name="check" color={c.background} size={SPACE.md} /></View> : null}
      </View>
    </View>
  );
}

/** A segmented control (Appearance: System, Light, Dark). One row, equal parts. */
export function Segmented<V extends string>({ value, options, onChange, testID }: { value: V; options: ReadonlyArray<{ id: V; label: string }>; onChange: (v: V) => void; testID: string }) {
  const { c } = useTheme();
  return (
    <View style={[st.segment, { backgroundColor: c.fill }]} accessibilityRole="radiogroup" testID={testID}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable key={o.id} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={o.label} onPress={() => onChange(o.id)} testID={`${testID}-${o.id}`}
            style={({ pressed }) => [st.segmentPart, on ? { backgroundColor: c.lift } : null, pressed ? { opacity: 0.6 } : null]}>
            {on ? <Icon name="check" color={c['foreground-strong']} size={SPACE.lg} /> : null}
            <T style={[TYPE.secondary, on ? SEMIBOLD : null, st.segmentText, { color: c['foreground-strong'] }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{o.label}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

const st = StyleSheet.create({
  grow: { flex: 1 },
  noShrink: { flexShrink: 0 },
  field: { minHeight: INPUT_SIZES.regular, borderRadius: RADIUS.control, borderWidth: HAIRLINE, paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm },
  area: { minHeight: TEXTAREA_SIZES.regular },
  off: { opacity: 0.38 },
  fieldWrap: { gap: SPACE.xs },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md },
  cancel: { minWidth: HIT, minHeight: HIT, alignItems: 'center', justifyContent: 'center' },
  searchBox: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: PHONE_GRID.gap, minHeight: HIT, borderRadius: HIT, paddingHorizontal: SPACE.md },
  searchLarge: { paddingVertical: SPACE.sm, paddingHorizontal: SPACE.lg },
  searchInput: { padding: 0, minHeight: HIT, lineHeight: undefined },
  clear: { width: HIT, height: HIT, alignItems: 'center', justifyContent: 'center', marginRight: -SPACE.md },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT + SPACE.xs, paddingVertical: SPACE.sm, paddingHorizontal: SPACE.md },
  tick: { position: 'absolute', left: SPACE.sm, top: 0, bottom: 0, justifyContent: 'center' },
  segment: { flexDirection: 'row', padding: SPACE.xs, borderRadius: RADIUS.control, gap: SPACE.xs },
  segmentPart: { flex: 1, /** A target is never under 44 pt on a touch screen, whatever the contract's size. */ minHeight: HIT, flexDirection: 'row', gap: SPACE.sm - SPACE.xs / 2, alignItems: 'center', justifyContent: 'center', borderRadius: RADIUS.well, paddingHorizontal: SPACE.sm },
  segmentText: { flexShrink: 1 },
});
