import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { CHROME_SCALE, HAIRLINE, HIT, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Chevron, Press, RoundButton, StopButton, T, Textarea } from '../kit';
import { useShotFocus } from '../shotFixture';
import { PHONE_REMOTE } from '@idx/protocol/config';

export interface ComposerChip { label: string; a11y: string; testID: string; ink?: string | undefined; trailing?: ReactNode; /** Opens its own picker; the box's options button opens the details. */ onPress?: (() => void) | undefined }

/**
 * The iPhone message box (spec 3.3). A raised surface, 8 pt from the screen sides, radius 20, one hairline, a soft shadow in light only.
 * Inside, top to bottom: ONE notice line (offline, a failed send, the voice state) at 13 pt; the text (17/22, grows to six lines); and
 * a bottom row: attach, the model chip and mode chip (quiet text and a chevron, no fill), then the mic and Send. With nothing typed the
 * mic takes Send's place. While the chat works and the box is empty, Stop takes it.
 *
 * `voice` replaces the text and the bottom row while a note is being recorded or written down. `micSlot` stays mounted in every phase
 * (a held press must not lose its button), so it hides itself when it is not wanted.
 */
export function Composer({ value, onChangeText, placeholder, onSend, sendEnabled, sendLabel, working, onStop, optionsLabel, onOptions, chips, micSlot, notice, voice }: {
  value: string; onChangeText: (t: string) => void; placeholder: string;
  onSend: () => void; sendEnabled: boolean; sendLabel: string;
  working: boolean; onStop: () => void;
  optionsLabel: string; onOptions: () => void;
  chips: readonly ComposerChip[];
  /** The voice-note button. */
  micSlot?: ReactNode;
  /** One line above the text (offline, queued, a send error, the voice error). */
  notice?: ReactNode;
  /** The recording or writing-it-down row. */
  voice?: ReactNode;
}) {
  const { c, name } = useTheme();
  const showStop = working && value.trim() === '';
  const hasText = value.trim() !== '';
  const focus = useShotFocus((x) => x.focus);
  return (
    <View style={st.wrap} testID="composer-wrap">
      <View style={[st.box, name === 'light' ? st.lift : null, { backgroundColor: c.raised, borderColor: c.hairline, shadowColor: c.scrim }]} testID="composer-box">
        {notice ? <View style={st.notice}>{notice}</View> : null}
        {voice ? null : (
          <Textarea value={value} onChangeText={onChangeText} placeholder={placeholder} autoFocus={focus} accessibilityLabel={placeholder} testID="composer" selectionColor={c.link}
            style={[st.input, { color: c['foreground-strong'], backgroundColor: 'transparent', borderWidth: 0, borderRadius: 0 }]} />
        )}
        <View style={st.row}>
          {/* One slot that swaps; the mic after it keeps its place in the tree, so a held press survives the swap. */}
          {voice ?? (
            <>
              <RoundButton icon="attach" label={optionsLabel} onPress={onOptions} testID="composer-options" />
              <View style={st.chips}>
                {chips.map((chip) => (
                  <Press key={chip.testID} label={chip.a11y} onPress={chip.onPress ?? onOptions} testID={chip.testID} hitSlop={SPACE.xs} style={st.chip}>
                    <T style={[TYPE.secondary, st.chipText, { color: chip.ink ?? c['ink-2'] }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{chip.label}</T>
                    {chip.trailing}
                    <Chevron color={c['ink-3']} dir="down" size={SPACE.sm + SPACE.xs / 2} />
                  </Press>
                ))}
              </View>
            </>
          )}
          {micSlot ? <View key="mic" testID="composer-mic-slot">{micSlot}</View> : null}
          {voice ? null : showStop ? <StopButton label={PHONE_REMOTE.app.stop} onPress={onStop} />
            : hasText ? <RoundButton icon="arrow-up" label={sendLabel} onPress={onSend} testID="send" tone="accent" disabled={!sendEnabled} /> : null}
        </View>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { paddingHorizontal: SPACE.sm, paddingTop: SPACE.sm },
  box: { borderWidth: HAIRLINE, borderRadius: RADIUS.composer, paddingHorizontal: SPACE.xs, paddingTop: SPACE.xs, paddingBottom: SPACE.xs },
  lift: { shadowOpacity: 0.12, shadowOffset: { width: 0, height: SPACE.xs / 2 }, shadowRadius: SPACE.sm },
  notice: { paddingHorizontal: SPACE.md, paddingTop: SPACE.sm },
  input: { minHeight: HIT, maxHeight: TYPE.body.lineHeight! * 6 + SPACE.md, paddingHorizontal: SPACE.md, paddingTop: SPACE.sm + SPACE.xs / 2, paddingBottom: SPACE.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, minHeight: HIT, paddingHorizontal: SPACE.xs },
  chips: { flexGrow: 1, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, overflow: 'hidden' },
  chip: { flexShrink: 0, minHeight: HIT, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs },
  chipText: { flexShrink: 1 },
});
