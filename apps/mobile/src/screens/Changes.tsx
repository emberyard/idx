import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { changeTotals, filesFrom, numberLines, phoneLines, type Connection } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { FileDiff } from '@idx/protocol/schemas';
import { back, useApp } from '../store';
import { HIT, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { ConnectionLine, Screen } from '../ui';
import { Button, EmptyState, NavBar, Press, Skeleton, T } from '../kit';
import { useProbe } from '../probe';

const A = PHONE_REMOTE.app;
const W = PHONE_WEB.copy.changes;

/**
 * IDX-1166 (lane F): a turn's changes on the iPhone app, read only (the Mac's `session.diff`). The same reading as the web phone app's Changes
 * screen: files with their counts, numbered lines, no wrap, and "n more lines on your Mac". Revert, accept and comments stay on the Mac.
 */
export function ChangesScreen({ conn, id, summaryId, path }: { conn: Connection; id: string; summaryId: string; /** The file the reader tapped: first, and opened. */ path?: string | undefined }) {
  const viewport = useProbe('viewport', 'changes-list', 'changes');
  const { c } = useTheme();
  const session = useApp((x) => x.sessions[id]);
  const online = useApp((x) => x.conn === 'online');
  const native = useApp((x) => x.nativeChrome);
  const [files, setFiles] = useState<FileDiff[] | null>(null);
  const [problem, setProblem] = useState<'gone' | 'failed' | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>(() => (path ? { [path]: true } : {}));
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
  return (
    <Screen testID="screen-changes" {...(native ? { edges: ['left', 'right', 'bottom'] } : {})}>
      {native ? null : <NavBar title={A.changesTitle} subtitle={session?.title || GLOSSARY.newChat} onBack={back} backLabel={A.back} />}
      <ConnectionLine />
      {problem === 'gone' ? <EmptyState title={A.changesUnavailable} testID="changes-gone" />
        : problem === 'failed' ? (
          <View style={st.pad}>
            <T style={[TYPE.rowTitle, { color: c['foreground-strong'] }]} testID="changes-failed">{W.failed}</T>
            <Button variant="secondary" label={W.retry} testID="changes-retry" disabled={!online} onPress={load} />
          </View>
        ) : files === null ? (online ? <Skeleton testID="changes-loading" /> : <EmptyState title={W.offline} testID="changes-offline" />)
          : files.length === 0 ? <EmptyState title={A.noChanges} testID="changes-empty" />
            : (
              <ScrollView ref={viewport} contentContainerStyle={st.page} testID="changes">
                {native ? <T style={[TYPE.meta, st.note, { color: c['ink-3'] }]} numberOfLines={1} testID="changes-chat">{session?.title || GLOSSARY.newChat}</T> : null}
                {total ? <T style={[TYPE.secondary, TYPE.num, st.pad, { color: c['ink-2'] }]} testID="changes-total">{A.filesCount(files.length)} · +{total.add} −{total.del}</T> : null}
                {(path ? [...files].sort((a, b) => Number(b.path === path) - Number(a.path === path)) : files).map((f, i) => {
                  const shown = open[f.path] ?? i < 3;
                  const binary = f.kind === 'binary' || f.kind === 'too_large';
                  const { lines, more } = binary ? { lines: [], more: 0 } : phoneLines(f.patch);
                  return (
                    <View key={f.path} style={st.file} testID="diff-file">
                      <Press onPress={() => setOpen((o) => ({ ...o, [f.path]: !shown }))} testID={`diff-head-${i}`} label={f.path} state={{ expanded: shown }} hitSlop={0} style={st.fileHead}>
                        <T style={[TYPE.secondary, SEMIBOLD, st.path, { color: c['foreground-strong'] }]} numberOfLines={2} ellipsizeMode="middle" cutOk>{f.path}</T>
                        <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]}>{binary ? (f.kind === 'binary' ? W.binary : W.tooLarge) : `+${f.add} \u2212${f.del}`}</T>
                      </Press>
                      {shown && !binary ? (
                        <ScrollView horizontal testID="diff-scroll" style={[st.well, { backgroundColor: c.well }]}>
                          <View>
                            {numberLines(lines).map((l, k) => (
                              <View key={k} style={[st.line, l.kind === 'add' ? { backgroundColor: c['diff-add'] } : l.kind === 'del' ? { backgroundColor: c['diff-del'] } : null]}>
                                <T style={[TYPE.code, TYPE.num, st.no, { color: c['well-muted'] }]}>{l.no ?? ''}</T>
                                <T style={[TYPE.code, { color: l.kind === 'hunk' ? c['well-muted'] : c['well-foreground'] }]}>{l.text || ' '}</T>
                              </View>
                            ))}
                          </View>
                        </ScrollView>
                      ) : null}
                      {shown && binary ? <T style={[TYPE.meta, st.note, { color: c['ink-3'] }]}>{f.kind === 'binary' ? A.binaryFile : A.tooLargeFile}</T> : null}
                      {shown && more > 0 ? <T style={[TYPE.meta, st.note, { color: c['ink-3'] }]} testID="diff-more">{A.moreOnMac(more)}</T> : null}
                    </View>
                  );
                })}
                <T style={[TYPE.meta, st.pad, { color: c['ink-3'] }]}>{A.changesReadOnly}</T>
              </ScrollView>
            )}
    </Screen>
  );
}

const st = StyleSheet.create({
  page: { paddingBottom: SPACE.xxl, gap: SPACE.md },
  pad: { paddingHorizontal: SPACE.lg, paddingVertical: SPACE.sm, gap: SPACE.md },
  note: { paddingHorizontal: SPACE.lg },
  /** A file is a plain row on the page with its code well under it: no box around the pair. */
  file: { gap: SPACE.sm },
  fileHead: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, paddingHorizontal: SPACE.lg, minHeight: HIT },
  path: { flex: 1 },
  well: { marginHorizontal: SPACE.lg, borderRadius: RADIUS.well },
  line: { flexDirection: 'row' },
  no: { minWidth: SPACE.xl + SPACE.lg, textAlign: 'right', paddingHorizontal: SPACE.sm },
});
