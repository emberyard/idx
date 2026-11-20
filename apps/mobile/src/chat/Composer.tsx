import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { CHROME_SCALE, HAIRLINE, HIT, MEDIUM, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Chevron, Icon, Press, T, Textarea } from '../kit';
import { StopButton } from './StopButton';
import { useShotFocus } from '../shotFixture';

/** The round controls inside the box: 36 pt drawn, 44 pt to touch. */
const ROUND = SPACE.xl + SPACE.md;
const TOUCH = (HIT - ROUND) / 2;
/** Composer corner (DESIGN-V3 §3: radius 20 on the phone). */
const BOX_RADIUS = SPACE.lg + SPACE.xs;

export interface ComposerChip { label: string; a11y: string; testID: string; ink?: string | undefined; bg?: string | undefined; trailing?: ReactNode }

/**
 * IDX-1256: the iPhone message box. A raised box (radius 20, hairline, soft shadow) pinned above the keyboard or the home bar: the text
 * (17 pt) on top; under it the options button at the left, what the chat runs on (model, mode) as quiet chips, then the voice slot and
 * Send at the right. While the chat works and the box is empty, Send becomes the labelled Stop.
 *
 * `micSlot` is where the voice-note button goes (another lane owns recording). It renders as given, just left of Send, and must be at
 * least 44 pt to touch. Nothing is drawn there until it is passed.
 */
export function Composer({ value, onChangeText, placeholder, onSend, sendEnabled, sendLabel, working, onStop, optionsLabel, onOptions, chips, micSlot, notice }: {
  value: string; onChangeText: (t: string) => void; placeholder: string;
  onSend: () => void; sendEnabled: boolean; sendLabel: string;
  working: boolean; onStop: () => void;
  optionsLabel: string; onOptions: () => void;
  chips: readonly ComposerChip[];
  /** The voice-note button (IDX-1247 lane). */
  micSlot?: ReactNode;
  /** One line above the box (offline, queued, a send error). */
  notice?: ReactNode;
}) {
  const { c, name } = useTheme();
  const showStop = working && value.trim() === '';
  const focus = useShotFocus((x) => x.focus);
  return (
    <View style={st.wrap}>
      {notice}
      <View style={[st.box, { backgroundColor: c.raised, borderColor: c.separator, shadowColor: c.scrim, shadowOpacity: name === 'dark' ? 1 : 0.4 }]} testID="composer-box">
        <Textarea value={value} onChangeText={onChangeText} placeholder={placeholder} autoFocus={focus} accessibilityLabel={placeholder} testID="composer" selectionColor={c.link}
          style={[st.input, { color: c['foreground-strong'], backgroundColor: 'transparent', borderWidth: 0, borderRadius: 0 }]} />
        <View style={st.row}>
          <Press label={optionsLabel} onPress={onOptions} testID="composer-options" hitSlop={TOUCH} style={[st.round, { backgroundColor: c.muted }]}>
            <Icon name="plus" color={c.foreground} size={SPACE.lg + SPACE.xs} />
          </Press>
          <View style={st.chips}>
            {chips.map((chip) => (
              <Press key={chip.testID} label={chip.a11y} onPress={onOptions} testID={chip.testID} hitSlop={TOUCH} style={[st.chip, chip.bg ? { backgroundColor: chip.bg } : null]}>
                <T style={[TYPE.footnote, MEDIUM, { color: chip.ink ?? c['muted-foreground'] }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{chip.label}</T>
                {chip.trailing}
                <Chevron color={c['subtle-foreground']} dir="down" size={SPACE.sm + SPACE.xs} />
              </Press>
            ))}
          </View>
          {micSlot ? <View testID="composer-mic-slot">{micSlot}</View> : null}
          {showStop ? <StopButton onPress={onStop} /> : (
            <Press label={sendLabel} disabled={!sendEnabled} onPress={onSend} testID="send" hitSlop={TOUCH}
              style={[st.round, { backgroundColor: sendEnabled ? c.accent : c.muted }]}>
              <Icon name="arrow-up" color={sendEnabled ? c['on-accent'] : c['subtle-foreground']} size={SPACE.lg + SPACE.xs} />
            </Press>
          )}
        </View>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { paddingHorizontal: SPACE.md, paddingTop: SPACE.sm, gap: SPACE.sm },
  box: {
    borderWidth: HAIRLINE, borderRadius: BOX_RADIUS, paddingTop: SPACE.xs, paddingBottom: SPACE.sm, paddingHorizontal: SPACE.sm, gap: SPACE.xs,
    shadowOffset: { width: 0, height: SPACE.xs }, shadowRadius: SPACE.md,
  },
  input: { minHeight: HIT, maxHeight: TYPE.body.lineHeight! * 6, paddingHorizontal: SPACE.sm, paddingTop: SPACE.sm, paddingBottom: SPACE.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  /** Grows from its content (a zero flex basis lays the chips out at no width first, which wraps their words). */
  chips: { flexGrow: 1, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, overflow: 'hidden' },
  /** A chip keeps its words whole (the chat's short model name and mode fit an SE); the row clips rather than cutting a word. */
  chip: { flexShrink: 0, minHeight: ROUND, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, paddingHorizontal: SPACE.sm, borderRadius: RADIUS.pill },
  shrink: { flexShrink: 1 },
  round: { width: ROUND, height: ROUND, borderRadius: ROUND / 2, alignItems: 'center', justifyContent: 'center' },
});
