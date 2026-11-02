import { useState } from 'react';
import { Linking, Pressable, ScrollView, Share, StyleSheet, View } from 'react-native';
import { parseMarkdown, splitFences, type Inline, type ListItem } from '@idx/phone-core';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { HAIRLINE, HIT, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { T } from '../ui';

export { splitFences };

const C = PHONE_CHAT_V2.copy;
const WIDE = 48;

/** Copies when the page has a clipboard; otherwise opens the share sheet, which includes Copy. */
export async function copyText(text: string): Promise<void> {
  const nav = (globalThis as { navigator?: { clipboard?: { writeText?: (s: string) => Promise<void> } } }).navigator;
  if (nav?.clipboard?.writeText) { await nav.clipboard.writeText(text); return; }
  await Share.share({ message: text });
}

function Inlines({ items, color, style }: { items: Inline[]; color: string; style?: object }) {
  const { c } = useTheme();
  return (
    <T style={[TYPE.prose, style, { color }]} selectable>
      {items.map((part, i) => {
        if (part.t === 'text') return <T key={i}>{part.s}</T>;
        if (part.t === 'strong') return <T key={i} style={SEMIBOLD}>{part.s}</T>;
        if (part.t === 'em') return <T key={i} style={st.em}>{part.s}</T>;
        if (part.t === 'code') return <T key={i} style={[TYPE.code, st.pill, { color: c['well-foreground'], backgroundColor: c.well }]}>{part.s}</T>;
        if (part.t === 'link' || part.t === 'url') {
          const href = part.t === 'link' ? part.href : part.href;
          const label = part.t === 'link' ? part.s : part.href;
          return (
            <T key={i} style={[TYPE.prose, { color: c.accent }]} accessibilityRole="link" onPress={() => void Linking.openURL(href)}>{label}</T>
          );
        }
        return (
          <T key={i} style={[TYPE.code, { color: c.accent }]} accessibilityRole="link" onPress={() => void copyText(part.s)}>{part.s}</T>
        );
      })}
    </T>
  );
}

function Items({ items, depth }: { items: ListItem[]; depth: number }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: SPACE.xs, marginLeft: depth > 0 ? SPACE.lg : 0 }}>
      {items.map((item, i) => (
        <View key={i} style={st.item}>
          <T style={[TYPE.prose, { color: c.foreground }]}>{item.task === null ? (item.ordered ? `${i + 1}.` : '•') : item.task ? '☑' : '☐'}</T>
          <View style={sFill}>
            <Inlines items={item.in} color={c.foreground} />
            {item.children.length > 0 ? <Items items={item.children} depth={depth + 1} /> : null}
          </View>
        </View>
      ))}
    </View>
  );
}

export function CodeBlock({ text, lang, open }: { text: string; lang?: string; open?: boolean }) {
  const { c } = useTheme();
  const [copied, setCopied] = useState(false);
  const lines = text.split('\n');
  const numbered = lines.length > 5;
  const wide = lines.some((l) => l.length > WIDE);
  const label = lang?.trim() ? lang.trim() : C.codeLang;
  return (
    <View style={[st.code, { backgroundColor: c.well, borderColor: c['well-border'] }]} testID="code-block">
      <View style={[st.codeHead, { borderBottomColor: c['well-border'] }]}>
        <T style={[TYPE.footnote, SEMIBOLD, { color: c['well-muted'] }]} testID="code-lang">{label}{open ? ' …' : ''}</T>
        <Pressable accessibilityRole="button" accessibilityLabel={C.copyCode} hitSlop={SPACE.sm} testID="code-copy"
          onPress={() => { void copyText(text).then(() => setCopied(true)); }}>
          <T style={[TYPE.footnote, SEMIBOLD, { color: c.accent }]}>{copied ? C.copied : C.copyCode}</T>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={st.codeInner}>
        <View>
          {lines.map((line, i) => (
            <View key={i} style={st.diffRow}>
              {numbered ? <T style={[TYPE.code, st.gutter, { color: c['well-muted'] }]}>{i + 1}</T> : null}
              <T style={[TYPE.code, { color: c['well-foreground'] }]} selectable>{line.length > 0 ? line : ' '}</T>
            </View>
          ))}
        </View>
      </ScrollView>
      {wide ? <T style={[TYPE.caption, st.hint, { color: c['well-muted'] }]}>{C.scrollHint}</T> : null}
    </View>
  );
}

function Table({ head, rows }: { head: Inline[][]; rows: Inline[][][] }) {
  const { c } = useTheme();
  const line = (cells: Inline[][], header: boolean, key: string) => (
    <View key={key} style={[st.tr, { borderBottomColor: c['well-border'], backgroundColor: header ? c.muted : 'transparent' }]}>
      {cells.map((cell, i) => (
        <View key={i} style={[st.td, { borderLeftColor: c['well-border'], borderLeftWidth: i === 0 ? 0 : HAIRLINE }]}>
          <Inlines items={cell} color={c.foreground} />
        </View>
      ))}
    </View>
  );
  const first = (cells: Inline[][]): Inline[][] => [cells[0] ?? [{ t: 'text', s: '' }]];
  return (
    <View style={[st.table, { borderColor: c['well-border'] }]} testID="md-table">
      <View>
        {line(first(head), true, 'h')}
        {rows.map((row, r) => line(first(row), false, `s${r}`))}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator style={sFill}>
        <View>
          {line(head.slice(1), true, 'hr')}
          {rows.map((row, r) => line(row.slice(1), false, `r${r}`))}
        </View>
      </ScrollView>
    </View>
  );
}

export function Prose({ text, color }: { text: string; color?: string }) {
  const { c } = useTheme();
  const ink = color ?? c.foreground;
  const blocks = parseMarkdown(text);
  return (
    <View style={st.prose}>
      {blocks.map((b, i) => {
        if (b.t === 'code') return <CodeBlock key={i} text={b.text} lang={b.lang} open={b.open} />;
        if (b.t === 'h') {
          const style = b.level === 1 ? TYPE.title3 : b.level === 2 ? TYPE.headline : SEMIBOLD;
          return <Inlines key={i} items={b.in} color={ink} style={style} />;
        }
        if (b.t === 'quote') return (
          <View key={i} style={[st.quote, { borderLeftColor: c.accent }]}>
            <Inlines items={b.in} color={c['muted-foreground']} />
          </View>
        );
        if (b.t === 'list') return <Items key={i} items={b.items} depth={0} />;
        if (b.t === 'table') return <Table key={i} head={b.head} rows={b.rows} />;
        return <Inlines key={i} items={b.in} color={ink} />;
      })}
    </View>
  );
}

const sFill = { flexGrow: 1, flexShrink: 1 } as const;
const st = StyleSheet.create({
  prose: { gap: SPACE.md },
  em: { fontStyle: 'italic' },
  pill: { borderRadius: RADIUS.code },
  item: { flexDirection: 'row', gap: SPACE.sm, alignItems: 'flex-start' },
  quote: { borderLeftWidth: SPACE.xs / 2, paddingLeft: SPACE.md },
  code: { borderRadius: RADIUS.control, borderWidth: HAIRLINE, overflow: 'hidden' },
  codeHead: { minHeight: HIT, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: SPACE.md, borderBottomWidth: HAIRLINE },
  codeInner: { paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm },
  hint: { paddingHorizontal: SPACE.md, paddingBottom: SPACE.sm },
  table: { flexDirection: 'row', borderWidth: HAIRLINE, borderRadius: RADIUS.control, overflow: 'hidden' },
  tr: { flexDirection: 'row', borderBottomWidth: HAIRLINE, minHeight: HIT - SPACE.sm },
  td: { paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm, maxWidth: 220 },
  diffRow: { flexDirection: 'row', alignItems: 'center' },
  gutter: { width: SPACE.xl, textAlign: 'right', marginRight: SPACE.sm },
});
