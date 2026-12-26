import { createContext, memo, useContext, useRef, useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import { Alert, Linking, StyleSheet, useWindowDimensions, View } from 'react-native';
import { PERF_ON, perfCount } from '../perfCount';
import { fitColumns, parseGrowing, parseMarkdown, splitFences, type Block, type Inline, type ListItem, type OpenMarkdown } from '@idx/phone-core';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { HAIRLINE, HIT, MAX_SCALE, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { PHONE_GRID } from '@idx/tokens';
import { s } from '../ui';
import { Icon, MenuArea, Press, T, TextButton, type MenuItem } from '../kit';
import { Sheet } from '../kit';
import { ChatChip } from '../chat/ChatChip';
import { CHAT_LINK } from '@idx/protocol/config-chat-links';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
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

/** What a tap inside a text can ask of the screen it is on. Outside a chat (a request card on the Inbox) there is none: see `openLink` and `Inlines`. */
export interface ReadingActions { linkFailed: () => void; path: (path: string) => void; /** Opens what an earlier turn changed. Absent: this Mac keeps no changes to open. */ turnChanges?: (messageId: string) => void }
export const ReadingCtx = createContext<ReadingActions | null>(null);

/** Opens a link; one that does not open says so (ticket 1899: it did nothing). */
export function openLink(href: string, on: ReadingActions | null): void {
  void Linking.openURL(href).catch(() => { if (on) on.linkFailed(); else Alert.alert(PHONE_CHAT.copy.linkFailed); });
}

/** A wrap chance inside a long unbroken token. The characters stay the same; copy still reads the original text. */
export function breakUnbroken(text: string): string {
  return text.replace(/\S{24,}/g, (run) => run.replace(/(.{24})(?=\S)/g, '$1\u200b'));
}

function Inlines({ items, color, style }: { items: Inline[]; color: string; style?: object | undefined }) {
  return <T style={[TYPE.reading, style, { color }]} selectable><Runs items={items} /></T>;
}

/** The runs of a line. A bold or italic run that holds code or a link draws its own runs inside. */
function Runs({ items }: { items: Inline[] }) {
  const { c } = useTheme();
  const on = useContext(ReadingCtx);
  return (
    <>
      {items.map((part, i) => {
        if (part.t === 'text') return <T key={i}>{breakUnbroken(part.s)}</T>;
        if (part.t === 'strong') return <T key={i} style={SEMIBOLD}>{part.in ? <Runs items={part.in} /> : breakUnbroken(part.s)}</T>;
        if (part.t === 'em') return <T key={i} style={st.em}>{part.in ? <Runs items={part.in} /> : breakUnbroken(part.s)}</T>;
        if (part.t === 'code') return <T key={i} style={[TYPE.code, st.pill, { color: c['well-foreground'], backgroundColor: c.well }]}>{breakUnbroken(part.s)}</T>;
        if (part.t === 'chat') return <ChatChip key={i} id={part.id} label={part.label} raw={part.raw} bare={part.bare} />;
        if (part.t === 'link' || part.t === 'url') {
          const href = part.t === 'link' ? part.href : part.href;
          const label = part.t === 'link' ? part.s : part.href;
          return (
            <T key={i} style={[TYPE.reading, st.link, { color: c.link }]} accessibilityRole="link" onPress={() => openLink(href, on)}>{breakUnbroken(label)}</T>
          );
        }
        return (
          <T key={i} style={[TYPE.code, st.link, { color: c.link }]} accessibilityRole="link" onPress={() => { if (on) on.path(part.s); else void copyText(part.s).catch(() => undefined); }}>{breakUnbroken(part.s)}</T>
        );
      })}
    </>
  );
}

function Items({ items, depth }: { items: ListItem[]; depth: number }) {
  const { c } = useTheme();
  // The mark is as tall as one line of the text beside it at every text size, so a bullet stays level with its first line.
  const line = TYPE.reading.lineHeight! * Math.min(useWindowDimensions().fontScale, MAX_SCALE);
  return (
    <View style={{ gap: SPACE.sm, marginLeft: depth > 0 ? SPACE.xs : 0, marginTop: depth > 0 ? SPACE.sm : 0 }}>
      {items.map((item, i) => (
        <View key={i} style={st.item}>
          {/* An 8 pt bullet, a tabular number, or a task box: one 24 pt column so every line starts on the same edge. */}
          <View style={[st.mark, { minHeight: line }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {item.task === null && !item.ordered ? <View style={[st.bullet, { backgroundColor: c['ink-2'] }]} />
              : <T style={[TYPE.reading, TYPE.num, { color: c['ink-2'] }]}>{item.task === null ? `${item.n ?? i + 1}.` : item.task ? '\u2611' : '\u2610'}</T>}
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
  const wide = lines.some((l) => l.length > WIDE);
  const label = lang?.trim() ? lang.trim() : C.codeLang;
  const action = (icon: 'full' | 'copy', word: string, onPress: () => void, testID: string, spoken = word) => (
    <Press onPress={onPress} testID={testID} label={spoken} style={st.inkHit} hitSlop={0}>
      <Icon name={icon} color={c['ink-2']} size={SPACE.lg} />
      <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{word}</T>
    </Press>
  );
  return (
    <View style={[st.code, { backgroundColor: c.lift, borderColor: c.hairline }]} testID="code-block">
      <View style={st.codeHead}>
        <T style={[TYPE.secondary, s.grow, { color: c['ink-3'] }]} numberOfLines={1} testID="code-lang">{label}{open ? ' …' : ''}</T>
        {every.length > 1 || wide ? action('full', PHONE_NATIVE.chat.fullScreen, () => setFull(true), 'code-full') : null}
        {action('copy', copied ? C.copied : C.copyCode, () => { void copyText(text).then(() => setCopied(true), () => undefined); }, 'code-copy', C.copyCode)}
      </View>
      {/* Ticket 2038: long lines wrap, so nothing is cut at the edge. One text, so a selection can run over several lines. */}
      <View style={st.codeInner}>
        <T style={[TYPE.code, { color: c.foreground }]} selectable testID="code-text">{lines.join('\n') || ' '}</T>
      </View>
      {every.length > CODE_SHOWN ? (
        <View style={st.codeMore}><TextButton inline expanded={all} label={all ? C.showLess : C.showMore(every.length - CODE_SHOWN)} onPress={() => setAll((v) => !v)} testID="code-more" /></View>
      ) : null}

      {/* Full screen: every line, wrapped, selectable (a long block is read here, not in a sideways scroll). */}
      {full ? <Sheet visible tall onClose={() => setFull(false)} title={label} testID="code-sheet"
        action={(
          <Press onPress={() => void copyText(text).catch(() => undefined)} testID="code-sheet-copy" label={C.copyCode} style={st.inkHit}>
            <T style={[TYPE.subhead, { color: c.foreground }]}>{C.copyCode}</T>
          </Press>
        )}>
        <View style={[st.sheetWell, { backgroundColor: c.well, borderColor: c['well-border'] }]}>
          <T style={[TYPE.code, { color: c['well-foreground'] }]} selectable testID="code-sheet-text">{softBreaks(text)}</T>
        </View>
      </Sheet> : null}
    </View>
  );
}

/** The words of a cell, to size its column. */
const cellText = (cell: Inline[]): string => cell.map((part) => ('s' in part ? part.s : part.t === 'chat' ? part.label ?? CHAT_LINK.copy.fallbackText : part.href)).join('');
/** Column widths in points that fit `fit`; null = the columns cannot stand side by side there. */
export function columnWidths(head: Inline[][], rows: Inline[][][], fit = Infinity, fontScale = 1): number[] | null {
  const cols = Math.max(head.length, ...rows.map((r) => r.length));
  return fitColumns(Array.from({ length: cols }, (_, i) => {
    const texts = [head[i] ?? [], ...rows.map((r) => r[i] ?? [])].map(cellText);
    return { longest: Math.max(...texts.map((x) => x.length)), word: Math.max(...texts.flatMap((x) => x.split(/\s+/).map((w) => w.length))) };
  }), fit, PHONE_GRID.gap, fontScale);
}

/**
 * A markdown table, never cut at the right edge (ticket 2024): its columns wrap inside the message width; where even the words cannot stand side
 * by side, each row is a short list of "column: value" lines.
 */
function Table({ head, rows }: { head: Inline[][]; rows: Inline[][][] }) {
  const { c } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  // IDX-1113: the room is the one the table really has (measured): inside a list item it is narrower than the screen.
  const [measured, setMeasured] = useState<number | null>(null);
  const most = width - PHONE_GRID.text - PHONE_GRID.edge;
  const room = measured !== null ? Math.min(measured, most) : most;
  const fitted = columnWidths(head, rows, room, Math.min(fontScale, MAX_SCALE));
  // The table is as wide as the text: room left over is shared by the columns in proportion.
  const total = fitted?.reduce((n, w) => n + w, 0) ?? 0;
  const widths = fitted && total > 0 && total < room ? fitted.map((w) => Math.floor((w * room) / total)) : fitted;
  const line = (cells: Inline[][], header: boolean, key: string, last = false) => (
    <View key={key} style={[st.tr, { borderBottomColor: c.hairline, borderBottomWidth: last ? 0 : HAIRLINE }]}>
      {widths!.map((w, i) => (
        <View key={i} style={[st.td, { width: w }]}>
          <Inlines items={cells[i] ?? []} color={header ? c['ink-3'] : c.foreground} style={header ? [TYPE.metaStrong] : TYPE.secondary} />
        </View>
      ))}
    </View>
  );
  const stacked = (cells: Inline[][], key: string, last: boolean) => (
    <View key={key} style={[st.stackRow, { borderBottomColor: c.hairline, borderBottomWidth: last ? 0 : HAIRLINE }]}>
      {cells.map((cell, i) => (
        <T key={i} style={[TYPE.secondary, { color: c.foreground }]} selectable>
          {head[i] && cellText(head[i]!) ? <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{`${cellText(head[i]!)}: `}</T> : null}
          <Runs items={cell} />
        </T>
      ))}
    </View>
  );
  return (
    <View style={st.tableOuter} onLayout={(e) => { const w = Math.floor(e.nativeEvent.layout.width); setMeasured((cur) => (cur === w ? cur : w)); }}>
      <View style={widths ? st.tableFit : null} testID="md-table-grid">
        {widths ? (
          <>
            {line(head, true, 'h')}
            {rows.map((row, r) => line(row, false, `r${r}`, r === rows.length - 1))}
          </>
        ) : rows.map((row, r) => stacked(row, `r${r}`, r === rows.length - 1))}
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

/** Room above a block: the thread's one step between paragraphs, more before a heading, less after it. */
function gapAbove(prev: Block | undefined, b: Block): number {
  if (!prev) return 0;
  if (prev.t === 'h') return SPACE.sm;
  if (b.t === 'h' || b.t === 'rule' || prev.t === 'rule') return SPACE.xl;
  return SPACE.md;
}

interface ProseProps {
  text: string; color?: string;
  /** What a long press on a paragraph, list or heading offers (not a table or code block, which scroll and press on their own). */
  menu?: readonly MenuItem[] | undefined;
  /** Ticket 1899: still being written. Only its open end is read again and nothing of it is kept in the cache. */
  live?: boolean | undefined;
}

export function Prose(p: ProseProps) {
  if (PERF_ON) perfCount.prose += 1;
  const open = useRef<OpenMarkdown | null>(null);
  if (p.live) open.current = parseGrowing(p.text, open.current);
  // The finished text that was just drawn while it was written is not read a second time.
  const blocks = open.current?.text === p.text ? open.current.blocks : parsedMarkdown(p.text);
  return (
    <View>
      {blocks.map((b, i) => <ProseBlock key={i} b={b} gap={gapAbove(blocks[i - 1], b)} color={p.color} menu={p.menu} />)}
    </View>
  );
}

/** One block. While an answer is written only its last blocks are new objects, so the ones above are not drawn again. */
const ProseBlock = memo(function ProseBlock({ b, gap, color, menu }: { b: Block; gap: number; color?: string | undefined; menu?: readonly MenuItem[] | undefined }) {
  const { c } = useTheme();
  const ink = color ?? c.foreground;
  const body = () => {
    if (b.t === 'code') return <CodeBlock text={b.text} lang={b.lang} open={b.open} />;
    // Headings 20 pt semibold for the two big levels, then the card-title weight; never larger than that inside a message.
    if (b.t === 'h') return <Inlines items={b.in} color={ink} style={b.level <= 2 ? TYPE.title3 : TYPE.cardTitle} />;
    if (b.t === 'quote') return <View style={[st.quote, { borderLeftColor: c.separator }]}><Inlines items={b.in} color={c['muted-foreground']} /></View>;
    if (b.t === 'list') return <Items items={b.items} depth={0} />;
    if (b.t === 'table') return <Table head={b.head} rows={b.rows} />;
    if (b.t === 'rule') return <View style={[st.rule, { backgroundColor: c.hairline }]} testID="md-rule" />;
    return <Inlines items={b.in} color={ink} />;
  };
  const own = b.t === 'code' || b.t === 'table';
  return <View style={gap > 0 ? { marginTop: gap } : null}>{menu && !own ? <MenuArea items={menu}>{body()}</MenuArea> : body()}</View>;
});

const sFill = { flexGrow: 1, flexShrink: 1 } as const;
const st = StyleSheet.create({
  em: { fontStyle: 'italic' },
  pill: { borderRadius: RADIUS.code },
  item: { flexDirection: 'row', gap: SPACE.xs, alignItems: 'flex-start' },
  mark: { minWidth: SPACE.xl, flexShrink: 0, alignItems: 'flex-start', justifyContent: 'center' },
  bullet: { width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.xs, marginLeft: SPACE.xs },
  quote: { borderLeftWidth: SPACE.xs / 2, paddingLeft: SPACE.md },
  code: { borderRadius: RADIUS.control, borderWidth: HAIRLINE, overflow: 'hidden' },
  codeHead: { minHeight: HIT, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: SPACE.lg, paddingHorizontal: SPACE.md },
  codeInner: { paddingHorizontal: SPACE.md, paddingBottom: SPACE.md },
  codeMore: { paddingHorizontal: SPACE.md },
  rule: { height: HAIRLINE },
  tableOuter: { alignSelf: 'stretch' },
  tableFit: { alignSelf: 'flex-start' },
  stackRow: { paddingVertical: SPACE.sm, gap: SPACE.xs },
  tr: { flexDirection: 'row', borderBottomWidth: HAIRLINE, minHeight: HIT - SPACE.sm },
  td: { paddingRight: PHONE_GRID.gap, paddingVertical: SPACE.sm, flexShrink: 0 },
  link: { textDecorationLine: 'underline' },
  inkHit: { minHeight: HIT, minWidth: HIT, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm - SPACE.xs / 2 },
  sheetWell: { borderRadius: RADIUS.control, borderWidth: HAIRLINE, padding: SPACE.md },
});
