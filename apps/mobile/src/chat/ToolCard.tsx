import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { stepTitle, tail, type DiffLine, type ToolCardData } from '@idx/phone-core';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { HAIRLINE, HIT, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { Chevron, T, s } from '../ui';

const C = PHONE_CHAT_V2.copy;

/**
 * IDX-746 P6: one tool step as a card. Collapsed: a status dot, one plain line and, for a file change, +N −M. Tap to open: a
 * read-only diff (the tool's own old and new text, never a file read), or the command and the tail of its output. Nothing here
 * can change a file or run anything.
 */
export function ToolCard({ card }: { card: ToolCardData }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const bad = card.state === 'failed';
  const dot = bad ? c.error : card.state === 'running' ? c['attn-running'] : c['muted-foreground'];
  const word = bad ? C.failed : card.state === 'running' ? C.running : C.done;
  return (
    <View style={[st.card, { backgroundColor: c.card, borderColor: bad ? c.error : c.separator }]} testID="step">
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${stepTitle(card.name, card.input)}, ${word}`}
        onPress={() => setOpen((o) => !o)} testID={`tool-${card.id}`} style={({ pressed }) => [st.head, pressed ? s.pressed : null]}>
        <View style={[st.dot, { backgroundColor: dot }]} />
        <T style={[TYPE.subhead, s.shrink, { color: bad ? c['error-foreground'] : c.foreground }]} numberOfLines={open ? undefined : 2}>{stepTitle(card.name, card.input)}{bad ? ` · ${C.failed}` : ''}</T>
        {card.diff ? (
          <T style={[TYPE.footnote, SEMIBOLD, st.counts]} maxFontSizeMultiplier={1.3}>
            <T style={{ color: c.success }}>+{card.diff.added}</T>{' '}<T style={{ color: c.error }}>−{card.diff.removed}</T>
          </T>
        ) : null}
        <Chevron color={c['muted-foreground']} dir={open ? 'up' : 'down'} size={SPACE.md} />
      </Pressable>
      {open ? <ToolBody card={card} /> : null}
    </View>
  );
}

function ToolBody({ card }: { card: ToolCardData }) {
  const { c } = useTheme();
  const [all, setAll] = useState(false);
  if (card.diff) {
    const lines = card.diff.lines;
    const shown = all ? lines : lines.slice(0, PHONE_CHAT_V2.diffMaxLines);
    return (
      <View style={st.body} testID="diff">
        {card.diff.file ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} numberOfLines={1}>{card.diff.file}</T> : null}
        <View style={[st.well, { backgroundColor: c.well, borderColor: c['well-border'] }]}>
          {shown.map((l, i) => <DiffRow key={i} l={l} />)}
        </View>
        {lines.length > PHONE_CHAT_V2.diffMaxLines ? (
          <Pressable accessibilityRole="button" onPress={() => setAll((a) => !a)} testID="diff-more" hitSlop={SPACE.sm}>
            <T style={[TYPE.footnote, { color: c.accent }]}>{all ? C.showLess : C.showMore(lines.length - shown.length)}</T>
          </Pressable>
        ) : null}
      </View>
    );
  }
  const cmd = typeof (card.input as { command?: unknown } | null)?.command === 'string' ? (card.input as { command: string }).command : null;
  const out = tail(card.output);
  return (
    <View style={st.body} testID="tool-output">
      {cmd ? <View style={[st.well, { backgroundColor: c.well, borderColor: c['well-border'] }]}><T style={[TYPE.code, { color: c['well-foreground'] }]} selectable>{cmd}</T></View> : null}
      <View style={[st.well, { backgroundColor: c.well, borderColor: c['well-border'] }]}>
        {out.lines.length === 0
          ? <T style={[TYPE.code, { color: c['well-muted'] }]}>{card.state === 'running' ? C.running : C.noOutput}</T>
          : <>
              {out.hidden > 0 ? <T style={[TYPE.code, { color: c['well-muted'] }]}>… {out.hidden}</T> : null}
              {out.lines.map((l, i) => <T key={i} style={[TYPE.code, { color: card.state === 'failed' ? c['error-foreground'] : c['well-foreground'] }]} selectable>{l}</T>)}
            </>}
      </View>
    </View>
  );
}

function DiffRow({ l }: { l: DiffLine }) {
  const { c } = useTheme();
  const color = l.kind === 'add' ? c.success : l.kind === 'del' ? c.error : c['well-foreground'];
  return <T style={[TYPE.code, { color }]} testID={`diff-${l.kind}`}>{l.kind === 'add' ? '+ ' : l.kind === 'del' ? '− ' : '  '}{l.text}</T>;
}

const st = StyleSheet.create({
  card: { borderRadius: RADIUS.card, borderWidth: HAIRLINE, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT, paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm },
  dot: { width: SPACE.xs * 1.5, height: SPACE.xs * 1.5, borderRadius: SPACE.xs },
  counts: { marginLeft: SPACE.xs },
  body: { gap: SPACE.sm, paddingHorizontal: SPACE.md, paddingBottom: SPACE.md },
  well: { borderRadius: RADIUS.control, borderWidth: HAIRLINE, padding: SPACE.sm + SPACE.xs / 2, gap: 0 },
});
