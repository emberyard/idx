import { useContext, useState, type ComponentRef, type ReactNode, type RefObject } from 'react';
import { StyleSheet, useWindowDimensions, View, type TextInput } from 'react-native';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { PHONE_GRID } from '@idx/tokens';
import { CHROME_SCALE, HAIRLINE, HIT, MAX_SCALE, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { HeldMenu, heldOnly, Lift, menuAccess, Press, RoundButton, T, Textarea, type MenuItem } from '../kit';
import { ProbeLayer, layerIn, useProbe } from '../probe';

/**
 * The iPhone message box, one shape everywhere. At rest it is ONE floating pill: +, the text, the mic. With the keyboard up or words in it the text takes
 * the whole width and the buttons stand in one row under it: +, `row` (mode and model as words, or another way to send), the mic, Send. Above them are
 * one notice line (offline, a failed send, the voice state) and the picture thumbnails. The other ways to send (`ways`) are on a long press of Send and
 * among its VoiceOver actions (ticket 2050). Stop is not here: it is above the box, so typing never hides it (ticket 1904).
 *
 * `voice` is drawn over the text while a note is recorded or written down. `micSlot` stays mounted in every phase (a held press must not lose its button),
 * so it hides itself when it is not wanted.
 */
export function Composer({ value, onChangeText, placeholder, onSend, sendEnabled, sendLabel, sendHint, sendWord, ways, row, rowLine, inputRef, optionsLabel, options, micSlot, notice, voice, autoFocus, attachments, onTyping }: {
  /** The text field got or lost the keyboard. */ onTyping?: ((on: boolean) => void) | undefined;
  value: string; onChangeText: (t: string) => void; placeholder: string;
  onSend: () => void; sendEnabled: boolean; sendLabel: string; /** Ticket 1899: what Send does now, read after its name (offline: the message waits here). */ sendHint?: string | undefined;
  /** Ticket 2039: Send says `sendLabel` in words instead of the arrow: it does something else than send a message. `tight` = with less room around them. */ sendWord?: 'wide' | 'tight' | undefined;
  /** The other ways to send what is written: a long press of Send. */ ways?: readonly MenuItem[] | undefined;
  /** Beside the + while he types; `rowLine`: it is too wide for that and takes the line above the buttons. */ row?: ReactNode; rowLine?: boolean | undefined;
  /** The text field, to put the keyboard up from elsewhere. */ inputRef?: RefObject<ComponentRef<typeof TextInput> | null> | undefined;
  /** What + offers (camera and library); absent: no room for it now. */ optionsLabel: string; options?: readonly MenuItem[] | undefined;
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
}) {
  const { c } = useTheme();
  const win = useWindowDimensions();
  const [typingNow, setTypingNow] = useState(!!autoFocus);
  const [side, setSide] = useState(HIT);
  const hasText = value.trim() !== '';
  const speaking = !!voice;
  const probe = useProbe('chrome', 'composer', 'message box', { strict: true });
  const layer = layerIn(useContext(ProbeLayer), 'composer');
  /** The text over its buttons. */
  const open = !speaking && (typingNow || value !== '');
  const scale = Math.min(win.fontScale, MAX_SCALE);
  const large = win.fontScale > PHONE_CHAT.wrapFromScale;
  const ownLine = !!rowLine;
  const { large: big, ...normal } = PHONE_CHAT.composer;
  // With another way to send there is a working line or a request above the box.
  const { maxLines, maxShare } = large ? { ...big, maxLines: ways ? big.besideLines : big.maxLines } : normal;
  // At rest the box holds only its hint: it grows as far as it keeps one line, so what stands above the box keeps its room.
  const line = open ? SPACE.xl * scale : TYPE.body.lineHeight! * Math.min(scale, CHROME_SCALE);
  const pad = open ? SPACE.sm : Math.max(SPACE.sm, (HIT - line) / 2);
  const maxHeight = Math.max(line + pad * 2, Math.min(line * maxLines, win.height * maxShare) + pad * 2);
  // Ticket 1899: Send appears with something to send. With nothing typed the mic has the right edge (Send, dimmed, only where there is no mic).
  const send = hasText || sendEnabled || !micSlot;
  const held = sendEnabled && hasText && ways && ways.length > 0 ? ways : undefined;
  const beside = open && row ? <View style={[st.words, ownLine ? st.wordsLine : null]} testID="composer-typing">{row}</View> : null;
  return (
    <View ref={probe} style={st.wrap} testID="composer-wrap"><ProbeLayer.Provider value={layer}>
      <Lift level="lift" fill="lift" radius={open ? RADIUS.composerOpen : RADIUS.composer} testID="composer-box" innerStyle={open ? st.open : st.rest}>
        {notice ? <View style={st.notice}>{notice}</View> : null}
        {attachments}
        {/*
          * The text field and the mic keep their place in the tree in every state: the keyboard must not drop and a held mic must not lose its press.
          * So only their styles change between the pill (the buttons stand over its two ends) and the open box (they follow the text on their own row).
          */}
        <View style={[speaking ? st.speaking : null, open ? st.lines : null]}>
          <View style={[open ? st.textOpen : { marginLeft: HIT + SPACE.sm, marginRight: side + SPACE.sm }, speaking ? st.unseen : null]} pointerEvents={speaking ? 'none' : 'auto'} accessibilityElementsHidden={speaking}>
            <Textarea ref={inputRef} value={value} onChangeText={onChangeText} placeholder={placeholder} autoFocus={!!autoFocus} maxFontSizeMultiplier={open ? MAX_SCALE : CHROME_SCALE} accessibilityLabel={placeholder} testID="composer" selectionColor={c.link}
              onFocus={() => { setTypingNow(true); onTyping?.(true); }} onBlur={() => { setTypingNow(false); onTyping?.(false); }}
              style={[st.text, open ? st.textLine : null, { paddingTop: pad, paddingBottom: pad, minHeight: line + pad * 2, maxHeight, color: c['foreground-strong'] }]} />
          </View>
          {ownLine ? beside : null}
          {speaking || !options ? null : <View style={open ? null : st.atLeft}><RoundButton icon="attach" label={optionsLabel} menu={options} testID="composer-options" /></View>}
          {speaking ? <View style={[st.voice, { right: side }]}>{voice}</View> : null}
          {ownLine ? null : beside}
          <View style={[st.right, open ? st.rightOpen : st.atRight]} onLayout={(e) => { const w = Math.ceil(e.nativeEvent.layout.width); setSide((cur) => (cur === w ? cur : w)); }}>
            {micSlot ? <View key="mic" testID="composer-mic-slot">{micSlot}</View> : null}
            {send ? (
              <View key="go" style={[st.go, speaking ? st.unseen : null]} pointerEvents={speaking ? 'none' : 'auto'} accessibilityElementsHidden={speaking}>
                {sendWord ? (
                  <Press {...(held ? { onLongPress: heldOnly, ...menuAccess(held) } : {})} label={sendLabel} hint={sendHint} onPress={onSend} disabled={!sendEnabled} testID="send" hitSlop={0} style={[st.sendWord, sendWord === 'tight' ? st.sendTight : null, sendEnabled ? { backgroundColor: c.accent } : { borderWidth: HAIRLINE, borderColor: c['field-border'] }]}>
                    <T style={[TYPE.section, st.sendText, { color: sendEnabled ? c['on-accent'] : c['ink-2'] }]}>{sendLabel}</T>
                    {held ? <HeldMenu items={held} testID="send-menu" title={PHONE_WORK.copy.send.hold} /> : null}
                  </Press>
                ) : <RoundButton icon="arrow-up" label={sendLabel} hint={sendHint} onPress={onSend} holdMenu={held} menuTitle={PHONE_WORK.copy.send.hold} testID="send" tone={hasText || sendEnabled ? 'accent' : 'quiet'} disabled={!sendEnabled} />}
              </View>
            ) : null}
          </View>
        </View>
      </Lift>
    </ProbeLayer.Provider></View>
  );
}

/** From the box's edge to its words, and to its round buttons. */
const WORDS_IN = SPACE.lg;
const BUTTONS_IN = SPACE.xs + HAIRLINE;
const st = StyleSheet.create({
  wrap: { paddingHorizontal: PHONE_GRID.edge, paddingTop: PHONE_GRID.gap },
  /** IDX-1354: 8 pt under the notice, so its Try again / Dismiss sit apart from Send and the mic below them. */
  notice: { paddingHorizontal: SPACE.md, paddingTop: SPACE.sm, paddingBottom: SPACE.sm },
  rest: { paddingVertical: SPACE.xs + SPACE.xs / 2, paddingHorizontal: BUTTONS_IN },
  open: { paddingTop: SPACE.xs, paddingBottom: BUTTONS_IN, paddingHorizontal: BUTTONS_IN },
  lines: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  text: { paddingHorizontal: SPACE.xs, backgroundColor: 'transparent', borderWidth: 0, borderRadius: 0 },
  textOpen: { width: '100%' },
  textLine: { paddingHorizontal: WORDS_IN - BUTTONS_IN, lineHeight: SPACE.xl },
  words: { flex: 1, minWidth: 0, minHeight: HIT, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, marginLeft: SPACE.sm },
  wordsLine: { flex: 0, flexBasis: 'auto', width: '100%', marginLeft: 0, paddingHorizontal: WORDS_IN - BUTTONS_IN, flexWrap: 'wrap', columnGap: SPACE.lg, rowGap: 0, marginBottom: SPACE.lg },
  speaking: { minHeight: SPACE.xxl + SPACE.xl, justifyContent: 'center' },
  unseen: { opacity: 0 },
  atLeft: { position: 'absolute', top: 0, bottom: 0, left: 0, flexDirection: 'row', alignItems: 'center' },
  right: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  rightOpen: { flexShrink: 1, marginLeft: 'auto', paddingLeft: SPACE.sm },
  go: { flexShrink: 1 },
  atRight: { position: 'absolute', top: 0, bottom: 0, right: 0 },
  voice: { position: 'absolute', left: 0, top: 0, bottom: 0, flexDirection: 'row', alignItems: 'center' },
  sendWord: { minHeight: HIT, paddingHorizontal: SPACE.lg, borderRadius: HIT / 2, alignItems: 'center', justifyContent: 'center' },
  sendTight: { paddingHorizontal: SPACE.md },
  sendText: { textAlign: 'center' },
});
