import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { stepTitle, tail, type DiffLine, type ToolCardData } from '@idx/phone-core';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { HAIRLINE, HIT, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { copyText } from '../screens/ChatParts';
import { Chevron, T, s } from '../ui';

const C = PHONE_CHAT_V2.copy;

/**
 * IDX-746 P6: one tool step as a card. Collapsed: a status dot, one plain line and, for a file change, +N −M. Tap to open: a
 * read-only diff (the tool's own old and new text, never a file read), or the command and the tail of its output. Nothing here
 * can change a file or run anything.
 */
export function ToolCard({ card }: { card: ToolCardData }) {
  const { c } = useTheme();
  // A failure opens by itself: its last lines are what you came to read.
  const [open, setOpen] = useState(card.state === 'failed');
  const bad = card.state === 'failed';
  const dot = bad ? c.error : card.state === 'running' ? c['attn-running'] : c['muted-foreground'];
  const word = bad ? C.failed : card.state === 'running' ? C.running : C.done;
  return (
    <View style={[st.card, { backgroundColor: 'transparent', borderColor: bad ? c.error : 'transparent' }]} testID="step">
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${stepTitle(card.name, card.input)}, ${word}`}
        onPress={() => setOpen((o) => !o)} testID={`tool-${card.id}`} style={({ pressed }) => [st.head, pressed ? s.pressed : null]}>
        <View style={[st.dot, { backgroundColor: dot }]} />
        <T style={[TYPE.subhead, s.shrink, { color: bad ? c['error-foreground'] : c['muted-foreground'] }]} numberOfLines={open ? undefined : 2}>{stepTitle(card.name, card.input)}{bad ? ` · ${C.failed}` : ''}</T>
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
        <ScrollView horizontal showsHorizontalScrollIndicator style={[st.well, { backgroundColor: c.well, borderColor: c['well-border'] }]} contentContainerStyle={st.diffWell}>
          <View style={st.diffCol}>
            {shown.map((l, i) => <DiffRow key={i} l={l} n={i + 1} />)}
          </View>
        </ScrollView>
        {lines.length > PHONE_CHAT_V2.diffMaxLines ? (
          <Pressable accessibilityRole="button" onPress={() => setAll((a) => !a)} testID="diff-more" hitSlop={SPACE.sm}>
            <T style={[TYPE.footnote, SEMIBOLD, { color: c.link }]}>{all ? C.showLess : C.showMore(lines.length - shown.length)}</T>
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
        <View style={st.outHead}>
          {out.hidden > 0 ? <T style={[TYPE.footnote, { color: c['well-muted'] }]} testID="output-hidden">{C.earlierLines(out.hidden)}</T> : <View />}
          {out.lines.length > 0 ? (
            <Pressable accessibilityRole="button" accessibilityLabel={C.copyOutput} onPress={() => void copyText(out.lines.join('\n'))} hitSlop={SPACE.sm} testID="output-copy">
              <T style={[TYPE.footnote, SEMIBOLD, { color: c.link }]}>{C.copyCode}</T>
            </Pressable>
          ) : null}
        </View>
        {out.lines.length === 0
          ? <T style={[TYPE.code, { color: c['well-muted'] }]}>{card.state === 'running' ? C.running : C.noOutput}</T>
          : (
            <ScrollView horizontal showsHorizontalScrollIndicator>
              <View>
                {out.lines.map((l, i) => {
                  const bad = card.state === 'failed' && /\b(error|fail|failed|exception)\b/i.test(l);
                  return <T key={i} style={[TYPE.code, { color: bad ? c['error-foreground'] : c['well-foreground'] }]} selectable testID={bad ? 'output-error' : 'output-line'}>{l || ' '}</T>;
                })}
              </View>
            </ScrollView>
          )}
      </View>
    </View>
  );
}

function DiffRow({ l, n }: { l: DiffLine; n: number }) {
  const { c } = useTheme();
  const hunk = l.text.startsWith('@@');
  const color = l.kind === 'add' ? c.success : l.kind === 'del' ? c.error : c['well-foreground'];
  const bg = l.kind === 'add' ? c['diff-add'] : l.kind === 'del' ? c['diff-del'] : 'transparent';
  return (
    <View style={[st.diffRow, { backgroundColor: bg }]} testID={`diff-${l.kind}`}>
      <T style={[TYPE.code, st.gutter, { color: c['well-muted'] }]}>{hunk ? '' : n}</T>
      <T style={[TYPE.code, { color }]} numberOfLines={1}>{l.kind === 'add' ? '+ ' : l.kind === 'del' ? '− ' : '  '}{l.text}</T>
    </View>
  );
}

const st = StyleSheet.create({
  card: { borderRadius: RADIUS.card, borderWidth: HAIRLINE, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT, paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm },
  dot: { width: SPACE.xs * 1.5, height: SPACE.xs * 1.5, borderRadius: SPACE.xs },
  counts: { marginLeft: SPACE.xs },
  body: { gap: SPACE.sm, paddingHorizontal: SPACE.md, paddingBottom: SPACE.md },
  well: { borderRadius: RADIUS.control, borderWidth: HAIRLINE, padding: SPACE.sm + SPACE.xs / 2, gap: SPACE.xs },
  outHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: SPACE.xl },
  diffWell: { flexGrow: 1 },
  diffCol: { minWidth: '100%' },
  diffRow: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch' },
  gutter: { width: SPACE.xl, textAlign: 'right', marginRight: SPACE.sm },
});
