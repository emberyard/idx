import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { stepTitle, tail, type DiffLine, type ToolCardData } from '@idx/phone-core';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { PHONE_OUTPUT } from '@idx/protocol/config-phone-output';
import { plainToolFailure } from '@idx/protocol/tool-failure';
import { HAIRLINE, HIT, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { copyText } from '../screens/ChatParts';
import { s } from '../ui';
import { Chevron, Icon, Press, T, TextButton } from '../kit';
import { useFullOutput } from './toolOutput';

const C = PHONE_CHAT_V2.copy;

/**
 * IDX-746 P6: one tool step as a card. Collapsed: a status dot, one plain line and, for a file change, +N −M. Tap to open: a
 * read-only diff (the tool's own old and new text, never a file read), or the command and the tail of its output. Nothing here
 * can change a file or run anything.
 */
export function ToolCard({ card }: { card: ToolCardData }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  if (card.state === 'failed') return <FailedStep card={card} open={open} onToggle={() => setOpen((o) => !o)} />;
  const word = card.state === 'running' ? C.running : C.done;
  return (
    <View style={st.card} testID="step">
      <Press state={{ expanded: open }} label={`${stepTitle(card.name, card.input)}, ${word}`}
        onPress={() => setOpen((o) => !o)} testID={`tool-${card.id}`} hitSlop={0} style={st.head}>
        <T style={[TYPE.secondary, s.shrink, { color: c['ink-2'] }]} numberOfLines={open ? undefined : 1}>{stepTitle(card.name, card.input)}</T>
        {card.diff ? (
          <T style={[TYPE.metaStrong, TYPE.num, st.counts]} maxFontSizeMultiplier={1.3}>
            <T style={{ color: c['ok-text'] }}>+{card.diff.added}</T>{' '}<T style={{ color: c['danger-text'] }}>−{card.diff.removed}</T>
          </T>
        ) : null}
        <Chevron color={c['ink-3']} dir={open ? 'up' : 'down'} size={SPACE.md} />
      </Press>
      {open ? <ToolBody card={card} /> : null}
    </View>
  );
}

/**
 * A failed step leads with one plain sentence ("3 tests failed in gateway.test.ts.") in normal ink with a red cross, never the raw command as a
 * red headline. The command and its log sit behind "Show details".
 */
function FailedStep({ card, open, onToggle }: { card: ToolCardData; open: boolean; onToggle: () => void }) {
  const { c } = useTheme();
  const command = typeof (card.input as { command?: unknown } | null)?.command === 'string' ? (card.input as { command: string }).command : undefined;
  // A shortened output comes with the sentence the Mac read from all of it (the failing line is often above the last twelve).
  const sentence = card.cut?.failure ?? plainToolFailure(card.output, command).sentence;
  return (
    <View style={st.card} testID="step">
      <View style={st.failHead} testID="step-failed">
        <View style={st.failIcon}><Icon name="close" color={c['danger-text']} size={SPACE.lg} /></View>
        <T style={[TYPE.secondary, s.shrink, { color: c['danger-text'] }]} testID="step-failed-sentence">{sentence}</T>
      </View>
      <View style={st.failLink}>
        <TextButton inline expanded={open} label={open ? C.hideDetails : C.showDetails} onPress={onToggle} testID={`tool-${card.id}`} />
      </View>
      {open ? <ToolBody card={card} /> : null}
    </View>
  );
}

function ToolBody({ card }: { card: ToolCardData }) {
  const { c } = useTheme();
  const [all, setAll] = useState(false);
  const full = useFullOutput(card.cut);
  if (card.diff) {
    const lines = card.diff.lines;
    const shown = all ? lines : lines.slice(0, PHONE_CHAT_V2.diffMaxLines);
    return (
      <View style={st.body} testID="diff">
        {card.diff.file ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} numberOfLines={1} ellipsizeMode="middle">{card.diff.file}</T> : null}
        <View style={[st.well, { backgroundColor: c.well, borderColor: c['well-border'] }]}>
          {shown.map((l, i) => <DiffRow key={i} l={l} n={i + 1} />)}
        </View>
        {lines.length > PHONE_CHAT_V2.diffMaxLines ? (
          <TextButton inline label={all ? C.showLess : C.showMore(lines.length - shown.length)} onPress={() => setAll((a) => !a)} testID="diff-more" />
        ) : null}
      </View>
    );
  }
  const cmd = typeof (card.input as { command?: unknown } | null)?.command === 'string' ? (card.input as { command: string }).command : null;
  const out = full.text !== null ? tail(full.text, PHONE_OUTPUT.fullMaxLines) : tail(card.output);
  // The Mac sent only the end: count what it left out from the whole output's size.
  const hidden = card.cut ? Math.max(0, card.cut.lines - out.lines.length) : out.hidden;
  const O = PHONE_OUTPUT.copy;
  return (
    <View style={st.body} testID="tool-output">
      {cmd ? <View style={[st.well, { backgroundColor: c.well, borderColor: c['well-border'] }]}><T style={[TYPE.code, { color: c['well-foreground'] }]} selectable>{cmd}</T></View> : null}
      <View style={[st.well, { backgroundColor: c.well, borderColor: c['well-border'] }]}>
        <View style={st.outHead}>
          {hidden > 0 ? <T style={[TYPE.footnote, { color: c['well-muted'] }]} testID="output-hidden">{C.earlierLines(hidden)}</T> : <View />}
          {out.lines.length > 0 ? (
            <Press onPress={() => void copyText(full.text ?? out.lines.join('\n')).catch(() => undefined)} testID="output-copy" label={C.copyOutput} style={{ minHeight: HIT, justifyContent: 'center' }}>
              <T style={[TYPE.footnote, { color: c.foreground }]}>{C.copyCode}</T>
            </Press>
          ) : null}
        </View>
        {out.lines.length === 0
          ? <T style={[TYPE.code, { color: c['well-muted'] }]}>{card.state === 'running' ? C.running : C.noOutput}</T>
          : (
            <View>
              {out.lines.map((l, i) => {
                const bad = card.state === 'failed' && /\b(error|fail|failed|exception)\b/i.test(l);
                return <T key={i} style={[TYPE.code, { color: bad ? c['danger-text'] : c['well-foreground'] }]} selectable testID={bad ? 'output-error' : 'output-line'}>{l || ' '}</T>;
              })}
            </View>
          )}
      </View>
      {card.cut && full.text === null ? (
        <TextButton inline label={full.state === 'loading' ? O.loading : O.showAll(card.cut.lines)} disabled={full.state === 'loading'} onPress={full.load} testID="output-all" />
      ) : null}
      {full.state === 'failed' ? <T style={[TYPE.footnote, { color: c['danger-text'] }]} testID="output-all-failed">{O.failed}</T> : null}
    </View>
  );
}

function DiffRow({ l, n }: { l: DiffLine; n: number }) {
  const { c } = useTheme();
  const hunk = l.text.startsWith('@@');
  const color = l.kind === 'add' ? c['ok-text'] : l.kind === 'del' ? c['danger-text'] : c['well-foreground'];
  const bg = l.kind === 'add' ? c['diff-add'] : l.kind === 'del' ? c['diff-del'] : 'transparent';
  return (
    <View style={[st.diffRow, { backgroundColor: bg }]} testID={`diff-${l.kind}`}>
      <T style={[TYPE.code, st.gutter, { color: c['well-muted'] }]}>{hunk ? '' : n}</T>
      <T style={[TYPE.code, s.grow, { color, flexShrink: 1 }]}>{l.kind === 'add' ? '+ ' : l.kind === 'del' ? '− ' : '  '}{l.text}</T>
    </View>
  );
}

const st = StyleSheet.create({
  card: { overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT - SPACE.xs, paddingVertical: SPACE.xs },
  dot: { width: SPACE.xs * 1.5, height: SPACE.xs * 1.5, borderRadius: SPACE.xs },
  counts: { marginLeft: SPACE.xs },
  failHead: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACE.sm, paddingTop: SPACE.xs },
  failIcon: { paddingTop: SPACE.xs / 2 },
  failLink: { paddingLeft: SPACE.lg + SPACE.sm },
  body: { gap: SPACE.sm, paddingBottom: SPACE.md },
  well: { borderRadius: RADIUS.control, borderWidth: HAIRLINE, padding: SPACE.sm + SPACE.xs / 2, gap: SPACE.xs },
  outHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: SPACE.xl },
  diffWell: { flexGrow: 1 },
  diffCol: { minWidth: '100%' },
  diffRow: { flexDirection: 'row', alignItems: 'flex-start', alignSelf: 'stretch' },
  gutter: { width: SPACE.xxl, textAlign: 'right', marginRight: SPACE.sm },
});
