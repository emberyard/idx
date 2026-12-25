import { useContext, useRef, useState, type ComponentRef, type ReactNode, type RefObject } from 'react';
import { StyleSheet, useWindowDimensions, View, type TextInput } from 'react-native';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { HIT, MAX_SCALE, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Lift, RoundButton, Textarea, type MenuItem } from '../kit';
import { ProbeLayer, layerIn, useProbe } from '../probe';

/**
 * The iPhone message box: ONE floating pill (see `Pill`) in a lifted sheet, with one notice line (offline, a failed send, the voice state) and the picture
 * thumbnails above it. While the text is being typed a second row holds `typing` (mode and model). Stop is not here: it is above the box, so typing never hides it (ticket 1904).
 *
 * `voice` is drawn over the text while a note is recorded or written down. `micSlot` stays mounted in every phase (a held press must not lose its button),
 * so it hides itself when it is not wanted.
 */
export function Composer({ value, onChangeText, placeholder, onSend, sendEnabled, sendLabel, sendHint, ways, inputRef, optionsLabel, options, micSlot, notice, voice, autoFocus, attachments, typing, onTyping }: {
  /** The text field got or lost the keyboard. */ onTyping?: ((on: boolean) => void) | undefined;
  value: string; onChangeText: (t: string) => void; placeholder: string;
  onSend: () => void; sendEnabled: boolean; sendLabel: string; /** Ticket 1899: what Send does now, read after its name (offline: the message waits here). */ sendHint?: string | undefined;
  /** ticket 1904: holding Send offers other ways to send (while the agent works). */ ways?: readonly MenuItem[] | undefined;
  /** The text field, to put the keyboard up from elsewhere. */ inputRef?: RefObject<ComponentRef<typeof TextInput> | null> | undefined;
  /** What + offers (camera and library). */ optionsLabel: string; options: readonly MenuItem[];
  /** The voice-note button. */
  micSlot?: ReactNode;
  /** One line above the text (offline, queued, a send error, the voice error). */
  notice?: ReactNode;
  /** The recording or writing-it-down row. */
  voice?: ReactNode;
  /** Opens with the keyboard up. */
  autoFocus?: boolean | undefined;
  /** The picture thumbnails, above the text. */
  attachments?: ReactNode;
  /** Ticket 2000: the second row, drawn only while the text field has the keyboard. */
  typing?: ReactNode;
}) {
  const [typingNow, setTypingNow] = useState(!!autoFocus);
  const hasText = value.trim() !== '';
  const probe = useProbe('chrome', 'composer', 'message box', { strict: true });
  const layer = layerIn(useContext(ProbeLayer), 'composer');
  return (
    <View ref={probe} style={st.wrap} testID="composer-wrap"><ProbeLayer.Provider value={layer}>
      <Lift level="lift" fill="lift" radius={RADIUS.composer} testID="composer-box" innerStyle={st.pillBox}>
        {notice ? <View style={st.notice}>{notice}</View> : null}
        {attachments}
        <Pill onTyping={(on) => { setTypingNow(on); onTyping?.(on); }} value={value} onChangeText={onChangeText} placeholder={placeholder} autoFocus={!!autoFocus} inputRef={inputRef} voice={voice} micSlot={micSlot}
          left={<RoundButton icon="attach" label={optionsLabel} menu={options} testID="composer-options" />}
          // Ticket 1899: Send appears with something to send. With nothing typed the mic has the right edge (Send, dimmed, only where there is no mic).
          // The other ways to send have a mark of their own beside Send, so nobody has to know to hold it.
          more={ways && hasText ? <RoundButton icon="more" label={PHONE_WORK.copy.send.hold} menu={ways} menuTitle={PHONE_WORK.copy.send.hold} testID="send-ways" /> : null}
          right={hasText || sendEnabled || !micSlot ? <RoundButton icon="arrow-up" label={sendLabel} hint={sendHint ?? (ways ? PHONE_WORK.copy.send.hold : undefined)} onPress={onSend} testID="send" tone={hasText || sendEnabled ? 'accent' : 'quiet'} disabled={!sendEnabled}
            holdMenu={ways} menuTitle={PHONE_WORK.copy.send.hold} delayLongPress={PHONE_CHAT.holdMs} /> : null} />
        {typingNow && typing ? <View style={st.typing} testID="composer-typing">{typing}</View> : null}
      </Lift>
    </ProbeLayer.Provider></View>
  );
}

/**
 * Ticket 1899: the text and its buttons. + at the left; at the right the mic, then Send once there is text. One line sits between the buttons; longer text
 * takes the whole width above them. The text field and the mic keep their place in the tree in every state: the keyboard must not drop and a held mic must
 * not lose its press, so a voice note is drawn over the text, not in its place.
 */
function Pill({ onTyping, value, onChangeText, placeholder, autoFocus, inputRef, voice, micSlot, left, right, more }: {
  more: ReactNode; onTyping: (on: boolean) => void; value: string; onChangeText: (t: string) => void; placeholder: string; autoFocus: boolean; inputRef?: RefObject<ComponentRef<typeof TextInput> | null> | undefined;
  voice?: ReactNode; micSlot?: ReactNode; left: ReactNode; right: ReactNode;
}) {
  const { c } = useTheme();
  const win = useWindowDimensions();
  const line = TYPE.body.lineHeight! * Math.min(win.fontScale, MAX_SCALE);
  const pad = Math.max(SPACE.sm, (HIT - line) / 2);
  const maxHeight = Math.max(line + pad * 2, Math.min(line * PHONE_CHAT.composer.maxLines, win.height * PHONE_CHAT.composer.maxShare) + pad * 2);
  // Tall from the letter that wrapped the line until the text is shorter than that again, so the box does not flip back and forth at the edge.
  const [wrappedAt, setWrappedAt] = useState<number | null>(null);
  const tall = value !== '' && (value.includes('\n') || (wrappedAt !== null && value.length >= wrappedAt));
  const now = useRef(value);
  now.current = value;
  const [side, setSide] = useState(HIT);
  const speaking = !!voice;
  return (
    <View style={speaking ? st.speaking : null}>
      <View style={[tall ? { paddingBottom: HIT } : { marginLeft: HIT + SPACE.xs, marginRight: side + SPACE.xs }, speaking ? st.unseen : null]} pointerEvents={speaking ? 'none' : 'auto'} accessibilityElementsHidden={speaking}>
        <Textarea ref={inputRef} value={value} onChangeText={onChangeText} placeholder={placeholder} autoFocus={autoFocus} accessibilityLabel={placeholder} testID="composer" selectionColor={c.link}
          onFocus={() => onTyping(true)} onBlur={() => onTyping(false)}
          // The height reported holds the text's padding.
          onContentSizeChange={(e) => { const h = e.nativeEvent.contentSize.height; if (now.current === '') setWrappedAt(null); else if (h > line * 1.5 + pad * 2) setWrappedAt((cur) => (cur === null ? now.current.length : Math.min(cur, now.current.length))); }}
          style={[st.pillText, { paddingTop: pad, paddingBottom: pad, minHeight: line + pad * 2, maxHeight, color: c['foreground-strong'] }]} />
      </View>
      {speaking ? null : <View style={[st.edge, tall ? st.low : st.middle, st.atLeft]}>{left}</View>}
      {speaking ? <View style={[st.voice, { right: side }]}>{voice}</View> : null}
      <View style={[st.edge, tall && !speaking ? st.low : st.middle, st.atRight]} onLayout={(e) => { const w = Math.ceil(e.nativeEvent.layout.width); setSide((cur) => (cur === w ? cur : w)); }}>
        {micSlot ? <View key="mic" testID="composer-mic-slot">{micSlot}</View> : null}
        {more && !speaking ? <View key="more">{more}</View> : null}
        {right ? <View key="go" style={speaking ? st.unseen : null} pointerEvents={speaking ? 'none' : 'auto'} accessibilityElementsHidden={speaking}>{right}</View> : null}
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { paddingHorizontal: SPACE.sm, paddingTop: SPACE.sm },
  /** IDX-1354: 8 pt under the notice, so its Try again / Dismiss sit apart from Send and the mic below them. */
  notice: { paddingHorizontal: SPACE.md, paddingTop: SPACE.sm, paddingBottom: SPACE.sm },
  pillBox: { padding: SPACE.xs + SPACE.xs / 2 },
  pillText: { paddingHorizontal: SPACE.sm, backgroundColor: 'transparent', borderWidth: 0, borderRadius: 0 },
  typing: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: SPACE.lg, paddingHorizontal: SPACE.md },
  speaking: { minHeight: SPACE.xxl + SPACE.xl, justifyContent: 'center' },
  unseen: { opacity: 0 },
  edge: { position: 'absolute', bottom: 0, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs },
  middle: { top: 0 },
  low: { height: HIT },
  atLeft: { left: 0 },
  atRight: { right: 0 },
  voice: { position: 'absolute', left: 0, top: 0, bottom: 0, flexDirection: 'row', alignItems: 'center' },
});
