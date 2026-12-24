import { useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import { Linking, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { PERF_ON, perfCount } from '../perfCount';
import { parseMarkdown, splitFences, type Inline, type ListItem } from '@idx/phone-core';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { HAIRLINE, HIT, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { s } from '../ui';
import { MenuArea, Press, T, TextButton } from '../kit';
import { Sheet } from '../chat/Sheet';
import { ChatChip } from '../chat/ChatChip';
import { CHAT_LINK } from '@idx/protocol/config-chat-links';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';

export { splitFences };

const C = PHONE_CHAT_V2.copy;
const WIDE = 48;
/** Lines of a code block drawn before "Show N more". */
export const CODE_SHOWN = 40;

/** Puts the text on the iPhone clipboard. It resolves only after the copy happened and rejects when it did not (ticket 1819). */
export async function copyText(text: string): Promise<void> {
  const ok = await Clipboard.setStringAsync(text);
  if (!ok) throw new Error('copy failed');
}

/** A wrap chance inside a long unbroken token. The characters stay the same; copy still reads the original text. */
export function breakUnbroken(text: string): string {
  return text.replace(/\S{24,}/g, (run) => run.replace(/(.{24})(?=\S)/g, '$1\u200b'));
}

function Inlines({ items, color, style }: { items: Inline[]; color: string; style?: object | undefined }) {
  const { c } = useTheme();
  return (
    <T style={[TYPE.reading, style, { color }]} selectable>
      {items.map((part, i) => {
        if (part.t === 'text') return <T key={i}>{breakUnbroken(part.s)}</T>;
        if (part.t === 'strong') return <T key={i} style={SEMIBOLD}>{breakUnbroken(part.s)}</T>;
        if (part.t === 'em') return <T key={i} style={st.em}>{breakUnbroken(part.s)}</T>;
        if (part.t === 'code') return <T key={i} style={[TYPE.code, st.pill, { color: c['well-foreground'], backgroundColor: c.well }]}>{breakUnbroken(part.s)}</T>;
        if (part.t === 'chat') return <ChatChip key={i} id={part.id} label={part.label} raw={part.raw} bare={part.bare} />;
        if (part.t === 'link' || part.t === 'url') {
          const href = part.t === 'link' ? part.href : part.href;
          const label = part.t === 'link' ? part.s : part.href;
          return (
            <T key={i} style={[TYPE.reading, st.link, { color: c.link }]} accessibilityRole="link" onPress={() => void Linking.openURL(href)}>{breakUnbroken(label)}</T>
          );
        }
        return (
          <T key={i} style={[TYPE.code, st.link, { color: c.link }]} accessibilityRole="link" onPress={() => void copyText(part.s).catch(() => undefined)}>{breakUnbroken(part.s)}</T>
        );
      })}
    </T>
  );
}

function Items({ items, depth }: { items: ListItem[]; depth: number }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: SPACE.sm, marginLeft: depth > 0 ? SPACE.lg : 0 }}>
      {items.map((item, i) => (
        <View key={i} style={st.item}>
          {/* An 8 pt bullet, a tabular number, or a task box: one 24 pt column so every line starts on the same edge. */}
          <View style={st.mark} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {item.task === null && !item.ordered ? <View style={[st.bullet, { backgroundColor: c['ink-2'] }]} />
              : <T style={[TYPE.reading, TYPE.num, { color: c['ink-2'] }]}>{item.task === null ? `${i + 1}.` : item.task ? '\u2611' : '\u2610'}</T>}
          </View>
          <View style={sFill}>
            <Inlines items={item.in} color={c.foreground} />
            {item.children.length > 0 ? <Items items={item.children} depth={depth + 1} /> : null}
          </View>
        </View>
      ))}
    </View>
  );
}

/** A wrap chance after punctuation, so a long line breaks at the syntax. Copy keeps the original text. */
export function softBreaks(line: string): string {
  return breakUnbroken(line).replace(/([,;:.()[\]{}])/g, '$1\u200b');
}

export function CodeBlock({ text, lang, open }: { text: string; lang?: string; open?: boolean }) {
  const { c } = useTheme();
  const [copied, setCopied] = useState(false);
  const [all, setAll] = useState(false);
  const [full, setFull] = useState(false);
  const every = text.split('\n');
  // A 400-line block draws its first lines and a "Show all" (copy always takes the whole text).
  const lines = all || every.length <= CODE_SHOWN ? every : every.slice(0, CODE_SHOWN);
  const numbered = lines.length > 5;
  const wide = lines.some((l) => l.length > WIDE);
  const label = lang?.trim() ? lang.trim() : C.codeLang;
  return (
    <View style={[st.code, { backgroundColor: c.well, borderColor: c['well-border'] }]} testID="code-block">
      <View style={[st.codeHead, { borderBottomColor: c['well-border'] }]}>
        <T style={[TYPE.footnote, SEMIBOLD, s.grow, { color: c['well-muted'] }]} testID="code-lang">{label}{open ? ' …' : ''}</T>
        {every.length > 1 || wide ? (
          <Press onPress={() => setFull(true)} testID="code-full" label={PHONE_NATIVE.chat.fullScreen} style={st.inkHit}>
            <T style={[TYPE.footnote, { color: c.foreground }]}>{PHONE_NATIVE.chat.fullScreen}</T>
          </Press>
        ) : null}
        <Press onPress={() => { void copyText(text).then(() => setCopied(true), () => undefined); }} testID="code-copy" label={C.copyCode} style={st.inkHit}>
          <T style={[TYPE.footnote, { color: c.foreground }]}>{copied ? C.copied : C.copyCode}</T>
        </Press>
      </View>
      <View style={st.codeInner}>
        {lines.map((line, i) => (
          <View key={i} style={st.diffRow}>
            {numbered ? <T style={[TYPE.code, st.gutter, { color: c['well-muted'] }]}>{i + 1}</T> : null}
            <T style={[TYPE.code, s.grow, { color: c['well-foreground'] }]} selectable>{line.length > 0 ? softBreaks(line) : ' '}</T>
          </View>
        ))}
      </View>
      {every.length > CODE_SHOWN ? (
        <TextButton inline expanded={all} label={all ? C.showLess : C.showMore(every.length - CODE_SHOWN)} onPress={() => setAll((v) => !v)} testID="code-more" />
      ) : null}

      {/* Full screen: every line, wrapped, selectable (a long block is read here, not in a sideways scroll). */}
      {full ? <Sheet visible tall onClose={() => setFull(false)} testID="code-sheet">
        <View style={[st.sheetHead]}>
          <T style={[TYPE.headline, s.grow, { color: c['foreground-strong'] }]}>{label}</T>
          <Press onPress={() => void copyText(text).catch(() => undefined)} testID="code-sheet-copy" label={C.copyCode} style={st.inkHit}>
            <T style={[TYPE.subhead, { color: c.foreground }]}>{C.copyCode}</T>
          </Press>
        </View>
        <View style={[st.sheetWell, { backgroundColor: c.well, borderColor: c['well-border'] }]}>
          <T style={[TYPE.code, { color: c['well-foreground'] }]} selectable testID="code-sheet-text">{softBreaks(text)}</T>
        </View>
      </Sheet> : null}
    </View>
  );
}

/** Plain length of a cell, to size its column. */
const cellChars = (cell: Inline[]): number => cell.reduce((n, part) => n + ('s' in part ? part.s.length : part.t === 'chat' ? (part.label ?? CHAT_LINK.copy.fallbackText).length : part.href.length), 0);
/** Column widths in points: about 8 pt per character of the longest cell, within [min, max]; long cells wrap inside. */
export function columnWidths(head: Inline[][], rows: Inline[][][], fit = Infinity): number[] {
  const cols = Math.max(head.length, ...rows.map((r) => r.length));
  const want = Array.from({ length: cols }, (_, i) => {
    const longest = Math.max(cellChars(head[i] ?? []), ...rows.map((r) => cellChars(r[i] ?? [])));
    return Math.min(TABLE_COL.max, Math.max(TABLE_COL.min, Math.round(longest * TABLE_COL.perChar + SPACE.xl)));
  });
  // Fit the screen when the columns can wrap to it (each keeps at least `min`); only a table that cannot fit scrolls sideways.
  const total = want.reduce((a, b) => a + b, 0);
  if (total <= fit) return want;
  const scale = Math.max(fit - cols * TABLE_COL.min, 0) / Math.max(total - cols * TABLE_COL.min, 1);
  return want.map((w) => Math.floor(TABLE_COL.min + (w - TABLE_COL.min) * Math.min(1, scale)));
}
/** The right-edge fade: a few thin slices of the page colour, each a little more opaque. */
const FADE_STEPS = 8;
const FADE_STEP_PT = SPACE.xs;
const TABLE_COL = { min: 72, max: 280, perChar: 10 } as const;

/**
 * A markdown table: columns stay as wide as their text (they wrap only past the column maximum) and the whole table scrolls
 * sideways inside the message width. Passing that width into columnWidths squeezed "not this app" onto two lines. Measuring
 * the table itself reported the content width, so the scroll view grew and the card clipped the last column mid-word.
 * The old split (first column fixed, the rest scrolling) let the two halves drift out of line.
 */
function Table({ head, rows }: { head: Inline[][]; rows: Inline[][][] }) {
  const { c } = useTheme();
  // IDX-1113: the frame is the width the table really has (measured), not the screen minus 32: inside a list item or a narrower column the screen-based
  // width was wider than the room, so the right of the table was clipped by its parent and the part that was cut could not be scrolled to.
  const room = useWindowDimensions().width - SPACE.lg * 2;
  const [measured, setMeasured] = useState<number | null>(null);
  const frame = measured !== null ? Math.min(measured, room) : room;
  const widths = columnWidths(head, rows);
  const line = (cells: Inline[][], header: boolean, key: string, last = false) => (
    <View key={key} style={[st.tr, { borderBottomColor: c.hairline, borderBottomWidth: last ? 0 : HAIRLINE, backgroundColor: header ? c.fill : 'transparent' }]}>
      {widths.map((w, i) => (
        <View key={i} style={[st.td, { width: w }]}>
          <Inlines items={cells[i] ?? []} color={c.foreground} style={header ? [TYPE.secondary, SEMIBOLD] : TYPE.secondary} />
        </View>
      ))}
    </View>
  );
  const total = widths.reduce((x, y) => x + y, 0);
  const [x, setX] = useState(0);
  const [content, setContent] = useState(total);
  // Columns hidden at the right edge: a soft fade says there is more to scroll to.
  const more = content - frame - x > SPACE.xs;
  return (
    <View style={st.tableOuter} onLayout={(e) => { const w = Math.floor(e.nativeEvent.layout.width); setMeasured((cur) => (cur === w ? cur : w)); }}>
    <View style={[st.table, { borderColor: c.hairline, width: frame }]} testID="md-table-grid">
      <ScrollView horizontal nestedScrollEnabled directionalLockEnabled showsHorizontalScrollIndicator style={{ width: frame }} contentContainerStyle={{ width: total }} scrollEventThrottle={32} testID="md-table-scroll"
        onScroll={(e) => setX(e.nativeEvent.contentOffset.x)} onContentSizeChange={(w) => setContent(w)}>
        <View style={{ width: total }}>
          {line(head, true, 'h')}
          {rows.map((row, r) => line(row, false, `r${r}`, r === rows.length - 1))}
        </View>
      </ScrollView>
      {more ? (
        <View pointerEvents="none" style={st.fade} testID="md-table-fade" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {Array.from({ length: FADE_STEPS }, (_, i) => <View key={i} style={{ width: FADE_STEP_PT, backgroundColor: c.background, opacity: (i + 1) / FADE_STEPS }} />)}
        </View>
      ) : null}
    </View>
    </View>
  );
}

/**
 * Markdown parsed once per text: a row that scrolls back into view (or the same reply in two places) reuses the blocks instead of parsing again.
 * Bounded so a very long session does not keep every old reply's blocks.
 */
const PARSED = new Map<string, ReturnType<typeof parseMarkdown>>();
const PARSED_MAX = 400;
export function parsedMarkdown(text: string): ReturnType<typeof parseMarkdown> {
  const hit = PARSED.get(text);
  if (hit) return hit;
  const blocks = parseMarkdown(text);
  if (PARSED.size >= PARSED_MAX) { const oldest = PARSED.keys().next().value; if (oldest !== undefined) PARSED.delete(oldest); }
  PARSED.set(text, blocks);
  return blocks;
}

export function Prose({ text, color, onMenu }: { text: string; color?: string; /** Long-press on a paragraph, list or heading (not a table or code block, which scroll and press on their own). */ onMenu?: () => void }) {
  if (PERF_ON) perfCount.prose += 1;
  const { c } = useTheme();
  const ink = color ?? c.foreground;
  const blocks = parsedMarkdown(text);
  return (
    <View style={st.prose}>
      {blocks.map((b, i) => {
        const node = block(b, i);
        if (!onMenu || b.t === 'code' || b.t === 'table') return node;
        return <MenuArea key={i} onMenu={onMenu}>{node}</MenuArea>;
      })}
    </View>
  );
  function block(b: (typeof blocks)[number], i: number) {
        if (b.t === 'code') return <CodeBlock key={i} text={b.text} lang={b.lang} open={b.open} />;
        if (b.t === 'h') {
          // Headings 20/26 semibold for the two big levels, then the card-title weight; never larger than that inside a message.
          const style = b.level <= 2 ? TYPE.title3 : TYPE.cardTitle;
          return <Inlines key={i} items={b.in} color={ink} style={style} />;
        }
        if (b.t === 'quote') return (
          <View key={i} style={[st.quote, { borderLeftColor: c.separator }]}>
            <Inlines items={b.in} color={c['muted-foreground']} />
          </View>
        );
        if (b.t === 'list') return <Items key={i} items={b.items} depth={0} />;
        if (b.t === 'table') return <Table key={i} head={b.head} rows={b.rows} />;
        return <Inlines key={i} items={b.in} color={ink} />;
  }
}

const sFill = { flexGrow: 1, flexShrink: 1 } as const;
const st = StyleSheet.create({
  prose: { gap: SPACE.md },
  em: { fontStyle: 'italic' },
  pill: { borderRadius: RADIUS.code },
  item: { flexDirection: 'row', gap: SPACE.xs, alignItems: 'flex-start' },
  mark: { width: SPACE.lg + SPACE.xs, minHeight: TYPE.reading.lineHeight!, alignItems: 'flex-start', justifyContent: 'center' },
  bullet: { width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.xs, marginLeft: SPACE.xs },
  quote: { borderLeftWidth: SPACE.xs / 2, paddingLeft: SPACE.md },
  code: { borderRadius: RADIUS.control, borderWidth: HAIRLINE, overflow: 'hidden' },
  codeHead: { minHeight: HIT, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: SPACE.md, paddingHorizontal: SPACE.md, borderBottomWidth: HAIRLINE },
  codeInner: { paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm },
  hint: { paddingHorizontal: SPACE.md, paddingBottom: SPACE.sm },
  tableOuter: { alignSelf: 'stretch' },
  table: { borderRadius: RADIUS.card, borderWidth: HAIRLINE, overflow: 'hidden' },
  fade: { position: 'absolute', top: 0, bottom: 0, right: 0, flexDirection: 'row' },
  tr: { flexDirection: 'row', borderBottomWidth: HAIRLINE, minHeight: HIT - SPACE.sm },
  td: { paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm, flexShrink: 0 },
  record: { borderWidth: HAIRLINE, borderRadius: RADIUS.control, paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm, gap: SPACE.xs },
  recordRow: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACE.md },
  recordLabel: { width: SPACE.xxl * 2 + SPACE.lg },
  link: { textDecorationLine: 'underline' },
  inkHit: { minHeight: HIT, justifyContent: 'center', paddingHorizontal: SPACE.xs },
  sheetHead: { flexDirection: 'row', alignItems: 'center' },
  sheetWell: { borderRadius: RADIUS.control, borderWidth: HAIRLINE, padding: SPACE.md },
  diffRow: { flexDirection: 'row', alignItems: 'flex-start' },
  gutter: { width: SPACE.xxl, textAlign: 'right', marginRight: SPACE.sm },
});
