import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, StyleSheet, useWindowDimensions, View } from 'react-native';
import { changeTotals, filesFrom, numberLines, phoneLines, type Connection, type DiffRow } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import type { FileDiff } from '@idx/protocol/schemas';
import { focusBox } from '../chat/boxFocus';
import { addToDraft } from '../drafts';
import { useReviewRest } from '../chat/WalkBar';
import { tapHaptic } from '../haptic';
import { keptStorage } from '../phoneStore';
import { reviewNext, useReview } from '../review';
import { useShotPicked } from '../shotFixture';
import { back, swap, useApp } from '../store';
import { HAIRLINE, HIT, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { ConnectionLine, Screen, s } from '../ui';
import { Button, Chevron, EmptyState, Icon, Press, Skeleton, T } from '../kit';
import { useProbe } from '../probe';
import { PHONE_GRID } from '@idx/tokens';

const A = PHONE_REMOTE.app;
const W = PHONE_WEB.copy.changes;
const K = PHONE_WORK.copy.changes;
const B = PHONE_WORK.copy.bar;

/** Which files of a turn he has looked at, kept on this phone. The turns opened last stay. */
const LOOKED = 'looked-at';
const LOOKED_MAX = 60;
type Looked = Record<string, string[]>;
function readLooked(): Looked {
  try { const d = JSON.parse(keptStorage.getItem(LOOKED) ?? 'null') as unknown; return typeof d === 'object' && d !== null && !Array.isArray(d) ? d as Looked : {}; } catch { return {}; }
}
function lookedIn(turn: string): string[] { const l = readLooked()[turn]; return Array.isArray(l) ? l.filter((x) => typeof x === 'string') : []; }
function saveLooked(turn: string, paths: string[]): void {
  const { [turn]: _old, ...rest } = readLooked();
  try { keptStorage.setItem(LOOKED, JSON.stringify(Object.fromEntries([...Object.entries(rest), [turn, paths] as const].slice(-LOOKED_MAX)))); } catch { /* the ticks stay for this visit */ }
}

interface Shown { path: string; name: string; dir: string; add: number; del: number; rows: readonly DiffRow[]; /** Lines left for the Mac. */ more: number; /** Why there are no lines. */ note: string | null }
type Item =
  | { key: string; kind: 'top' }
  | { key: string; kind: 'file'; file: Shown; at: number; open: boolean; looked: boolean }
  | { key: string; kind: 'line'; path: string; at: number; row: DiffRow }
  | { key: string; kind: 'note'; text: string };
/** Lines `from` to `to` of one file. */
interface Picked { path: string; from: number; to: number }

const shownOf = (f: FileDiff): Shown => {
  const cut = f.path.lastIndexOf('/');
  const note = f.kind === 'binary' ? A.binaryFile : f.kind === 'too_large' ? A.tooLargeFile : null;
  const { lines, more } = note ? { lines: [], more: 0 } : phoneLines(f.patch);
  return { path: f.path, name: f.path.slice(cut + 1), dir: cut < 0 ? '' : f.path.slice(0, cut), add: f.add, del: f.del, rows: numberLines(lines), more, note };
};

/** What goes into the message box: the file and line, then the lines as they are in the change. */
function quoted(file: Shown, p: Picked): string {
  const rows = file.rows.slice(p.from, p.to + 1).filter((r) => r.kind !== 'hunk');
  const nos = rows.flatMap((r) => (r.no === null ? [] : [r.no]));
  const at = nos.length === 0 ? '' : Math.min(...nos) === Math.max(...nos) ? `:${nos[0]}` : `:${Math.min(...nos)}-${Math.max(...nos)}`;
  const text = rows.map((r) => r.text).join('\n');
  const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `\`${file.path}${at}\`\n${fence}diff\n${text}\n${fence}\n`;
}

/**
 * ticket 1904: a turn's changes, one file after another, first the one he tapped (the Mac's `session.diff`; revert and accept stay on the Mac). A file's head
 * stays on screen while its lines pass; its Reviewed box folds it away. Lines wrap. A tap picks a line, more taps in the same file extend
 * it, and "Ask about this line" puts the file, the line and its text into the chat's message box. One virtual list: only what is near the screen is drawn.
 */
export function ChangesScreen({ conn, id, summaryId, path }: { conn: Connection; id: string; summaryId: string; /** The file the reader tapped: first, and opened. */ path?: string | undefined }) {
  const viewport = useProbe('viewport', 'changes-list', 'changes');
  const { c } = useTheme();
  const list = useRef<FlatList<Item>>(null);
  const session = useApp((x) => x.sessions[id]);
  const online = useApp((x) => x.conn === 'online');
  const [files, setFiles] = useState<FileDiff[] | null>(null);
  const [problem, setProblem] = useState<'gone' | 'failed' | null>(null);
  const [looked, setLooked] = useState<readonly string[]>(() => lookedIn(summaryId));
  /** Folded or opened by hand; a file he has looked at is folded, the one he tapped is not. */
  const [folds, setFolds] = useState<Readonly<Record<string, boolean>>>(() => (path ? { [path]: false } : {}));
  const [picked, setPicked] = useState<Picked | null>(() => { const shot = useShotPicked.getState().picked; return shot && path ? { path, ...shot } : null; });
  const loadGen = useRef(0);
  const load = useCallback(() => {
    const mine = ++loadGen.current;
    setProblem(null);
    void conn.call('session.diff', { sessionId: id, messageId: summaryId }).then((got) => {
      if (mine !== loadGen.current) return;
      const ok = filesFrom(got);
      if (ok) setFiles(ok); else setProblem('failed');
    }, (e: unknown) => {
      if (mine !== loadGen.current) return;
      setProblem(/not ?found|gone|missing/i.test(e instanceof Error ? e.message : String(e)) ? 'gone' : 'failed');
    });
  }, [conn, id, summaryId]);
  useEffect(() => { if (online) load(); }, [online, load]);
  const total = files ? changeTotals(files) : undefined;
  const shown = useMemo(() => (files ?? []).map(shownOf).sort((a, b) => Number(b.path === path) - Number(a.path === path)), [files, path]);
  const { items, heads } = useMemo(() => {
    const seen = new Set(looked);
    const out: Item[] = [{ key: 'top', kind: 'top' }];
    const at: number[] = [];
    shown.forEach((file, i) => {
      const open = !(folds[file.path] ?? seen.has(file.path));
      at.push(out.length);
      out.push({ key: `f:${file.path}`, kind: 'file', file, at: i, open, looked: seen.has(file.path) });
      if (!open) return;
      if (file.note) out.push({ key: `n:${file.path}`, kind: 'note', text: file.note });
      file.rows.forEach((row, n) => out.push({ key: `l:${file.path}:${n}`, kind: 'line', path: file.path, at: n, row }));
      if (file.more > 0) out.push({ key: `m:${file.path}`, kind: 'note', text: A.moreOnMac(file.more) });
    });
    return { items: out, heads: at };
  }, [shown, folds, looked]);

  /** A file folded from inside its lines leaves its head at the top, not a place further down the next files. */
  const keepHead = useRef<number | null>(null);
  useEffect(() => {
    const at = keepHead.current;
    keepHead.current = null;
    if (at !== null && heads[at] !== undefined) list.current?.scrollToIndex({ index: heads[at], viewPosition: 0, animated: false });
  }, [heads]);
  const top = useRef(0);
  const headsNow = useRef(heads);
  headsNow.current = heads;
  const fold = useCallback((file: Shown, at: number, closed: boolean) => {
    if (closed && top.current > (headsNow.current[at] ?? 0)) keepHead.current = at;
    if (closed) setPicked((p) => (p?.path === file.path ? null : p));
    setFolds((x) => ({ ...x, [file.path]: closed }));
  }, []);
  const look = useCallback((file: Shown, at: number, on: boolean) => {
    tapHaptic();
    setLooked((x) => { const next = on ? [...x.filter((p) => p !== file.path), file.path] : x.filter((p) => p !== file.path); saveLooked(summaryId, next); return next; });
    fold(file, at, on);
  }, [fold, summaryId]);
  const pick = useCallback((p: string, at: number) => {
    setPicked((x) => (x?.path !== p ? { path: p, from: at, to: at } : x.from === at && x.to === at ? null : { path: p, from: Math.min(x.from, at), to: Math.max(x.to, at) }));
  }, []);
  const onView = useRef(({ viewableItems }: { viewableItems: Array<{ index?: number | null | undefined }> }) => { top.current = viewableItems.find((v) => !headsNow.current.includes(v.index ?? -1))?.index ?? 0; });

  const pickedFile = picked ? shown.find((f) => f.path === picked.path) : undefined;
  const lines = picked && pickedFile ? pickedFile.rows.slice(picked.from, picked.to + 1).filter((r) => r.kind !== 'hunk').length : 0;
  /** The chat this came from is under this page; from anywhere else the chat takes its place. */
  const toChat = () => { const under = useApp.getState().history.at(-1)?.route; if (under?.name === 'chat' && under.id === id) back(); else swap({ name: 'chat', id }); };
  const ask = () => {
    if (!picked || !pickedFile) return;
    addToDraft(id, quoted(pickedFile, picked));
    setPicked(null);
    focusBox(id);
    toChat();
  };
  const held = useReview((x) => x.held?.sessionId === id);
  const last = useReviewRest(id) === 0;
  // The page over the chat goes first, so the next result takes the chat's place and Back still leads to the list.
  const good = () => { toChat(); reviewNext(conn); };

  const renderItem = useCallback(({ item }: { item: Item }) => {
    if (item.kind === 'line') return <Line row={item.row} path={item.path} at={item.at} on={picked?.path === item.path && item.at >= picked.from && item.at <= picked.to} onPick={pick} />;
    if (item.kind === 'file') return <Head file={item.file} at={item.at} open={item.open} looked={item.looked} onFold={fold} onLook={look} />;
    if (item.kind === 'note') return <T style={[TYPE.meta, st.note, { color: c['ink-3'] }]} testID="diff-more">{item.text}</T>;
    return (
      <View style={st.top}>
        <T style={[TYPE.meta, { color: c['ink-3'] }]} numberOfLines={1} cutOk testID="changes-chat">{session?.title || GLOSSARY.newChat}</T>
        {total ? <T style={[TYPE.secondary, TYPE.num, { color: c['ink-2'] }]} testID="changes-total">{A.filesCount(shown.length)} · +{total.add} −{total.del}</T> : null}
      </View>
    );
  }, [picked, pick, fold, look, c, session?.title, total?.add, total?.del, shown.length]);

  return (
    <Screen testID="screen-changes" edges={['left', 'right', 'bottom']}>
      <ConnectionLine />
      {files !== null ? (
        files.length === 0 ? <EmptyState title={A.noChanges} testID="changes-empty" /> : (
          <>
            <View ref={viewport} style={s.fill}>
              <FlatList ref={list} data={items} keyExtractor={keyOf} renderItem={renderItem} stickyHeaderIndices={heads} testID="changes" contentContainerStyle={st.page}
                initialNumToRender={FIRST} maxToRenderPerBatch={FIRST} windowSize={7} onViewableItemsChanged={onView.current} onScrollToIndexFailed={noop} />
            </View>
            <View style={[st.foot, { borderTopColor: c.hairline, backgroundColor: c.background }]}>
              {picked ? (
                <>
                  <T style={[TYPE.meta, TYPE.num, s.grow, { color: c['ink-2'] }]} numberOfLines={2} testID="changes-picked">{K.selected(lines)}</T>
                  <Button variant="quiet" label={K.clear} onPress={() => setPicked(null)} testID="changes-clear" style={st.keep} />
                  <Button variant="primary" label={lines === 1 ? K.ask : K.askMany} onPress={ask} testID="changes-ask" />
                </>
              ) : (
                <>
                  <T style={[TYPE.meta, s.grow, { color: c['ink-3'] }]} numberOfLines={2}>{K.hint}</T>
                  {held ? <Button label={last ? B.goodLast : B.good} accessibilityHint={last ? B.goodLastHelp : B.goodHelp} onPress={good} testID="changes-good" style={st.keep} /> : null}
                </>
              )}
            </View>
          </>
        )
      ) : problem === 'gone' ? <EmptyState title={A.changesUnavailable} testID="changes-gone" />
        : problem === 'failed' ? (
          <View style={st.pad}>
            <T style={[TYPE.rowTitle, { color: c['foreground-strong'] }]} testID="changes-failed">{W.failed}</T>
            <Button variant="secondary" label={W.retry} testID="changes-retry" disabled={!online} onPress={load} />
          </View>
        ) : online ? <Skeleton testID="changes-loading" /> : <EmptyState title={W.offline} testID="changes-offline" />}
    </Screen>
  );
}

/** Rows drawn first and per step while scrolling: about one screen of lines. */
const FIRST = 40;
const keyOf = (x: Item): string => x.key;
const noop = (): void => undefined;

/** A file's head: a tap folds its lines, the box at its end is an empty ring that says Mark reviewed until he taps it, then Reviewed with its check. It stays at the top while its lines pass under it. At large text the box stands under the name. */
const Head = memo(function Head({ file, at, open, looked, onFold, onLook }: { file: Shown; at: number; open: boolean; looked: boolean; onFold: (f: Shown, at: number, closed: boolean) => void; onLook: (f: Shown, at: number, on: boolean) => void }) {
  const { c } = useTheme();
  const large = useWindowDimensions().fontScale >= PHONE_INBOX.stackScale;
  return (
    <View style={[st.head, large ? st.headLarge : null, { backgroundColor: c.background, borderTopColor: c.hairline }]} testID="diff-file">
      <Press onPress={() => onFold(file, at, open)} testID={`diff-head-${at}`} label={`${file.path}, +${file.add} \u2212${file.del}`} state={{ expanded: open }} hitSlop={0} style={[st.fold, large ? st.foldLarge : null]}>
        <Chevron color={c['ink-3']} dir={open ? 'down' : 'right'} size={SPACE.md} />
        <View style={st.names}>
          <T style={[TYPE.secondary, SEMIBOLD, { color: looked ? c['ink-2'] : c['foreground-strong'] }]} numberOfLines={1} ellipsizeMode="middle" cutOk>{file.name}</T>
          {file.dir ? <T style={[TYPE.caption, { color: c['ink-3'] }]} numberOfLines={1} ellipsizeMode="middle" cutOk>{file.dir}</T> : null}
        </View>
        <T style={[TYPE.meta, TYPE.num, { color: c['ok-text'] }]}>+{file.add} <T style={[TYPE.meta, TYPE.num, { color: c['danger-text'] }]}>{`\u2212${file.del}`}</T></T>
      </Press>
      <Press role="checkbox" onPress={() => onLook(file, at, !looked)} testID={`diff-looked-${at}`} label={`${looked ? K.looked : K.look}: ${file.name}`} state={{ checked: looked }} hitSlop={0} style={st.tick}>
        <T style={[TYPE.meta, { color: looked ? c['ink-2'] : c.foreground }]}>{looked ? K.looked : K.look}</T>
        <View style={[st.ring, looked ? { backgroundColor: c.fill, borderColor: c.fill } : { borderColor: c['ink-3'] }]}>{looked ? <Icon name="check" color={c['ok-text']} size={SPACE.md} /> : null}</View>
      </Press>
    </View>
  );
});

/** One line, wrapped. The words "Lines 12-20" between two places are not a line. */
const Line = memo(function Line({ row, path, at, on, onPick }: { row: DiffRow; path: string; at: number; on: boolean; onPick: (path: string, at: number) => void }) {
  const { c } = useTheme();
  if (row.kind === 'hunk') return <T style={[TYPE.meta, st.hunk, { color: c['well-muted'], backgroundColor: c.well }]}>{row.text}</T>;
  return (
    <View style={{ backgroundColor: c.well }}>
      <View style={[st.line, row.kind === 'add' ? { backgroundColor: c['diff-add'] } : row.kind === 'del' ? { backgroundColor: c['diff-del'] } : null]}>
        {on ? <View pointerEvents="none" style={[st.on, { backgroundColor: c['accent-tint'], borderLeftColor: c.accent }]} /> : null}
        <T style={[TYPE.code, TYPE.num, st.no, { color: on ? c['foreground-strong'] : c['well-muted'] }]} accessible={false}>{row.no ?? ''}</T>
        <T style={[TYPE.code, st.text, { color: c['well-foreground'] }]} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityHint={K.ask} onPress={() => onPick(path, at)} suppressHighlighting testID={`diff-line-${at}`}>{row.text || ' '}</T>
      </View>
    </View>
  );
});

const st = StyleSheet.create({
  page: { paddingBottom: SPACE.lg },
  pad: { paddingHorizontal: SPACE.lg, paddingVertical: SPACE.sm, gap: SPACE.md },
  top: { paddingHorizontal: SPACE.lg, paddingVertical: SPACE.sm, gap: SPACE.xs / 2 },
  note: { paddingHorizontal: SPACE.lg, paddingVertical: SPACE.md },
  head: { flexDirection: 'row', alignItems: 'center', gap: PHONE_GRID.gap, minHeight: HIT, borderTopWidth: HAIRLINE },
  headLarge: { flexDirection: 'column', alignItems: 'stretch' },
  foldLarge: { flex: 0, paddingRight: SPACE.lg },
  fold: { flex: 1, minHeight: HIT, flexDirection: 'row', alignItems: 'center', gap: SPACE.md, paddingLeft: SPACE.lg },
  names: { flex: 1, minWidth: 0 },
  tick: { minHeight: HIT, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: SPACE.sm - SPACE.xs / 2, paddingHorizontal: SPACE.lg },
  ring: { width: SPACE.xl, height: SPACE.xl, borderRadius: SPACE.md, borderWidth: HAIRLINE, alignItems: 'center', justifyContent: 'center' },
  hunk: { paddingHorizontal: SPACE.lg, paddingVertical: SPACE.sm },
  line: { flexDirection: 'row', paddingVertical: SPACE.xs / 2, paddingRight: SPACE.lg },
  on: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, borderLeftWidth: SPACE.xs - 1 },
  no: { minWidth: SPACE.xl + SPACE.lg, textAlign: 'right', paddingRight: SPACE.sm },
  text: { flex: 1 },
  foot: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.lg, paddingVertical: SPACE.sm, borderTopWidth: HAIRLINE },
  keep: { flexShrink: 0 },
});
