import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { filesFrom, numberLines, phoneLines, type Connection } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { FileDiff } from '@idx/protocol/schemas';
import { back, useApp } from '../store';
import { HAIRLINE, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { Bar, Screen } from '../ui';
import { Button, EmptyState, Skeleton, T } from '../kit';

const A = PHONE_REMOTE.app;
const W = PHONE_WEB.copy.changes;

/**
 * IDX-1166 (lane F): a turn's changes on the iPhone app, read only (the Mac's `session.diff`). The same reading as the web phone app's Changes
 * screen: files with their counts, numbered lines, no wrap, and "n more lines on your Mac". Revert, accept and comments stay on the Mac.
 */
export function ChangesScreen({ conn, id, summaryId }: { conn: Connection; id: string; summaryId: string }) {
  const { c } = useTheme();
  const session = useApp((x) => x.sessions[id]);
  const online = useApp((x) => x.conn === 'online');
  const [files, setFiles] = useState<FileDiff[] | null>(null);
  const [problem, setProblem] = useState<'gone' | 'failed' | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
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
  const total = files?.reduce((n, f) => ({ add: n.add + f.add, del: n.del + f.del }), { add: 0, del: 0 });
  return (
    <Screen testID="screen-changes">
      <Bar title={A.changesTitle} subtitle={session?.title || GLOSSARY.newChat} onBack={back} />
      {problem === 'gone' ? <EmptyState title={A.changesUnavailable} testID="changes-gone" />
        : problem === 'failed' ? (
          <View style={st.pad}>
            <T style={[TYPE.body, { color: c['foreground-strong'] }]} testID="changes-failed">{W.failed}</T>
            <Button variant="secondary" label={W.retry} testID="changes-retry" disabled={!online} onPress={load} />
          </View>
        ) : files === null ? (online ? <Skeleton testID="changes-loading" /> : <EmptyState title={W.offline} testID="changes-offline" />)
          : files.length === 0 ? <EmptyState title={A.noChanges} testID="changes-empty" />
            : (
              <ScrollView contentContainerStyle={st.page} testID="changes">
                {total ? <T style={[TYPE.subhead, TYPE.num, st.pad, { color: c['muted-foreground'] }]} testID="changes-total">{A.filesCount(files.length)} · +{total.add} −{total.del}</T> : null}
                {files.map((f, i) => {
                  const shown = open[f.path] ?? i < 3;
                  const binary = f.kind === 'binary' || f.kind === 'too_large';
                  const { lines, more } = binary ? { lines: [], more: 0 } : phoneLines(f.patch);
                  return (
                    <View key={f.path} style={[st.file, { backgroundColor: c.card, borderColor: c.separator }]} testID="diff-file">
                      <T accessibilityRole="button" onPress={() => setOpen((o) => ({ ...o, [f.path]: !shown }))} style={[TYPE.subhead, SEMIBOLD, st.fileHead, { color: c['foreground-strong'] }]} numberOfLines={2} ellipsizeMode="middle">
                        {f.path}{'  '}{binary ? (f.kind === 'binary' ? W.binary : W.tooLarge) : `+${f.add} −${f.del}`}
                      </T>
                      {shown && !binary ? (
                        <ScrollView horizontal testID="diff-scroll" style={{ backgroundColor: c.well }}>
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
                      {shown && binary ? <T style={[TYPE.footnote, st.pad, { color: c['muted-foreground'] }]}>{f.kind === 'binary' ? A.binaryFile : A.tooLargeFile}</T> : null}
                      {shown && more > 0 ? <T style={[TYPE.footnote, st.pad, { color: c['muted-foreground'] }]} testID="diff-more">{A.moreOnMac(more)}</T> : null}
                    </View>
                  );
                })}
                <T style={[TYPE.footnote, st.pad, { color: c['muted-foreground'] }]}>{A.changesReadOnly}</T>
              </ScrollView>
            )}
    </Screen>
  );
}

const st = StyleSheet.create({
  page: { paddingBottom: SPACE.xxl, gap: SPACE.md },
  pad: { paddingHorizontal: SPACE.lg, paddingVertical: SPACE.sm, gap: SPACE.md },
  file: { marginHorizontal: SPACE.lg, borderWidth: HAIRLINE, borderRadius: RADIUS.card, overflow: 'hidden' },
  fileHead: { paddingHorizontal: SPACE.md, paddingVertical: SPACE.md, minHeight: SPACE.xxl + SPACE.xs },
  line: { flexDirection: 'row' },
  no: { minWidth: SPACE.xl + SPACE.lg, textAlign: 'right', paddingHorizontal: SPACE.sm },
});
