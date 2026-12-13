import { useContext, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { CHROME_SCALE, HIT, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Chevron, Lift, Press, RoundButton, StopButton, T, Textarea } from '../kit';
import { BrandMark, isBrandIcon } from '../BrandMark';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { ProbeLayer, layerIn, useProbe } from '../probe';

export interface ComposerChip {
  label: string; a11y: string; testID: string; ink?: string | undefined;
  /** The chip's own quiet fill (default: the neutral control fill). */ bg?: string | undefined;
  /** The agent kind (claude, codex, ...): its mark is drawn in monochrome ink before the label, so the chip reads "mark Opus 5.5" at a glance. */ mark?: string | undefined; trailing?: ReactNode; /** Opens its own picker; the box's options button opens the details. */ onPress?: (() => void) | undefined }

/**
 * The iPhone message box (spec 3.3). A lifted sheet (composer fill, one rim, top light, a long soft drop), 8 pt from the screen sides, radius 20.
 * Inside, top to bottom: ONE notice line (offline, a failed send, the voice state) at 13 pt; the text (17/22, grows to six lines); and
 * a bottom row: attach, the model chip (agent mark + model name) and the mode chip in words, each a quiet filled control 32 pt tall with a 44 pt hit area, then the mic and Send. With nothing typed the
 * mic takes Send's place. While the chat works and the box is empty, Stop takes it.
 *
 * `voice` replaces the text and the bottom row while a note is being recorded or written down. `micSlot` stays mounted in every phase
 * (a held press must not lose its button), so it hides itself when it is not wanted.
 */
export function Composer({ value, onChangeText, placeholder, onSend, sendEnabled, sendLabel, working, onStop, optionsLabel, onOptions, chips, micSlot, notice, voice, autoFocus, compact, attachments, keyboardUp, onFocusChange }: {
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
  /** Opens with the keyboard up. */
  autoFocus?: boolean | undefined;
  /** IDX-1113 look pass: ONE floating pill (the chat): round +, the text, round mic, round send. The model and mode live in "This chat". */
  compact?: boolean;
  /** The picture thumbnails, above the text. */
  attachments?: ReactNode;
  /** IDX-1592: the on-screen keyboard is up: the pill is the text and Send only (the add and mic buttons come back with the keyboard down). */
  keyboardUp?: boolean | undefined;
  /** The text field gained or lost focus (the chat pins a waiting request above the box while the person types a reply). */
  onFocusChange?: ((focused: boolean) => void) | undefined;
}) {
  const { c } = useTheme();
  const showStop = working && value.trim() === '';
  const hasText = value.trim() !== '';
  const probe = useProbe('chrome', 'composer', 'message box', { strict: true });
  const layer = layerIn(useContext(ProbeLayer), 'composer');
  if (compact) {
    return (
      <View ref={probe} style={st.wrap} testID="composer-wrap"><ProbeLayer.Provider value={layer}>
        <Lift level="lift" fill="lift" radius={RADIUS.composer} testID="composer-box" innerStyle={st.pillBox}>
          {notice ? <View style={st.notice}>{notice}</View> : null}
          {attachments}
          <View style={st.pill}>
            {voice ?? (
              <>
                {keyboardUp ? null : <RoundButton icon="attach" label={optionsLabel} onPress={onOptions} testID="composer-options" />}
                <View style={st.pillInput}>
                  <Textarea value={value} onChangeText={onChangeText} placeholder={placeholder} autoFocus={!!autoFocus} accessibilityLabel={placeholder} testID="composer" selectionColor={c.link}
                    onFocus={() => onFocusChange?.(true)} onBlur={() => onFocusChange?.(false)}
                    style={[st.input, st.inputPill, { color: c['foreground-strong'], backgroundColor: 'transparent', borderWidth: 0, borderRadius: 0 }]} />
                </View>
              </>
            )}
            {micSlot && (voice || !keyboardUp) ? <View key="mic" testID="composer-mic-slot">{micSlot}</View> : null}
            {voice ? null : showStop ? <StopButton label={PHONE_REMOTE.app.stop} onPress={onStop} />
              : <RoundButton icon="arrow-up" label={sendLabel} onPress={onSend} testID="send" tone={hasText ? 'accent' : 'quiet'} disabled={!sendEnabled} />}
          </View>
        </Lift>
      </ProbeLayer.Provider></View>
    );
  }
  return (
    <View ref={probe} style={st.wrap} testID="composer-wrap"><ProbeLayer.Provider value={layer}>
      <Lift level="lift" fill="lift" radius={RADIUS.composer} testID="composer-box" innerStyle={st.box}>
        {notice ? <View style={st.notice}>{notice}</View> : null}
        {attachments}
        {voice ? null : (
          <Textarea value={value} onChangeText={onChangeText} placeholder={placeholder} autoFocus={!!autoFocus} accessibilityLabel={placeholder} testID="composer" selectionColor={c.link}
            style={[st.input, { color: c['foreground-strong'], backgroundColor: 'transparent', borderWidth: 0, borderRadius: 0 }]} />
        )}
        <View style={st.row}>
          {/* One slot that swaps; the mic after it keeps its place in the tree, so a held press survives the swap. */}
          {voice ?? (
            <>
              <RoundButton icon="attach" label={optionsLabel} onPress={onOptions} testID="composer-options" />
              <View style={st.chips}>
                {chips.map((chip, i) => (
                  // IDX-1354: the first chip (the model: long names) gives way first; a short word after it (the mode) keeps its word. On the iPhone SE both
                  // were cut to a few letters ("Default m…", "Ask f…").
                  <Press key={chip.testID} label={chip.a11y} onPress={chip.onPress ?? onOptions} testID={chip.testID} hitSlop={{ top: CHIP_SLOP, bottom: CHIP_SLOP, left: SPACE.xs, right: SPACE.xs }} style={[st.chip, i > 0 && chip.label.length <= SHORT_CHIP ? st.keep : null, { backgroundColor: chip.bg ?? c.fill }]}>
                    {chip.mark && isBrandIcon(chip.mark) ? <BrandMark id={chip.mark} size={16} mono={chip.ink ?? c['foreground-strong']} /> : null}
                    <T style={[TYPE.secondary, st.chipText, { color: chip.ink ?? c.foreground }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{chip.label}</T>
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
      </Lift>
    </ProbeLayer.Provider></View>
  );
}

/** Chips draw 32 pt tall; the slop above and below brings the touch area to 44 pt. */
const CHIP_H = SPACE.xl + SPACE.sm;
const CHIP_SLOP = (HIT - CHIP_H) / 2;
/** A chip label this short is kept whole (a mode word); longer ones shrink with an ellipsis. */
const SHORT_CHIP = 12;

const st = StyleSheet.create({
  wrap: { paddingHorizontal: SPACE.sm, paddingTop: SPACE.sm },
  box: { paddingHorizontal: SPACE.xs, paddingTop: SPACE.xs, paddingBottom: SPACE.xs },
  /** IDX-1354: 8 pt under the notice, so its Try again / Dismiss sit apart from Send and the mic below them. */
  notice: { paddingHorizontal: SPACE.md, paddingTop: SPACE.sm, paddingBottom: SPACE.sm },
  pillBox: { padding: SPACE.xs + SPACE.xs / 2 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT + SPACE.xs },
  pillInput: { flex: 1, minWidth: 0 },
  inputPill: { paddingHorizontal: SPACE.xs, minHeight: HIT },
  input: { minHeight: HIT, maxHeight: TYPE.body.lineHeight! * 6 + SPACE.md, paddingHorizontal: SPACE.md, paddingTop: SPACE.sm + SPACE.xs / 2, paddingBottom: SPACE.xs },
  /** IDX-1354: 8 pt between the round buttons and the chips (it was 4 pt: the mode chip sat 4 pt from the mic). */
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT, paddingHorizontal: SPACE.xs },
  chips: { flexGrow: 1, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, overflow: 'hidden' },
  chip: { flexShrink: 1, height: CHIP_H, paddingHorizontal: SPACE.md, borderRadius: CHIP_H / 2, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs },
  chipText: { flexShrink: 1 },
  keep: { flexShrink: 0 },
});
