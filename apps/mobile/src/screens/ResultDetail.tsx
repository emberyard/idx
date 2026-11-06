import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { nextAction, type Connection } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import type { ChatResult } from '@idx/protocol/schemas';
import { back, go, useApp } from '../store';
import { HAIRLINE, SPACE, TYPE, useTheme } from '../theme';
import { Bar, Btn, EmptyState, Group, Screen, SectionTitle, SkeletonRows, T } from '../ui';

const A = PHONE_REMOTE.app;
const R = PHONE_REMOTE.v2.result;

/**
 * IDX-746: the finished answer as a story (lab screen 7 A). Always on. `session.result` with `detail: true` (already on the phone
 * allow-list). A Mac that sends no detail keeps the short summary. Reply opens the chat. See changes opens the chat too: the native
 * app has no file diff yet.
 */
export function ResultDetailScreen({ conn, id }: { conn: Connection; id: string }) {
  const { c } = useTheme();
  const session = useApp((x) => x.sessions[id]);
  const [result, setResult] = useState<ChatResult | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [filesOpen, setFilesOpen] = useState(false);
  useEffect(() => {
    let live = true;
    setFailed(false);
    setResult(undefined);
    void conn.call('session.result', { id, detail: true }).then((r) => { if (live) setResult(r); }, () => { if (live) { setResult(null); setFailed(true); } });
    return () => { live = false; };
  }, [conn, id, attempt]);

  const title = session?.title || GLOSSARY.newChat;
  if (result === undefined) {
    return (
      <Screen testID="screen-result">
        <Bar title={A.result} onBack={back} />
        <SkeletonRows testID="result-loading" />
      </Screen>
    );
  }
  if (!result) {
    return (
      <Screen testID="screen-result">
        <Bar title={A.result} onBack={back} />
        {failed
          ? <EmptyState title={R.detailsFailed} actionLabel={PHONE_NATIVE.mac.retry} onAction={() => setAttempt((n) => n + 1)} testID="result-failed" />
          : <EmptyState title={R.detailsMissing} testID="result-missing" />}
      </Screen>
    );
  }
  const d = result.detail;
  const next = nextAction(result);
  const worked = result.workedMs !== null ? A.worked(Math.round(result.workedMs / UNITS.secondMs), result.steps ?? 0) : null;
  const lines = (items: readonly string[], testID: string) => (
    items.length === 0 ? null : (
      <Group testID={testID}>
        {items.map((x, i) => (
          <View key={x} style={[st.line, i > 0 ? { borderTopWidth: HAIRLINE, borderTopColor: c.separator } : null]}>
            <T style={[TYPE.subhead, { color: c.foreground }]}>{x}</T>
          </View>
        ))}
      </Group>
    )
  );
  const fileTone = (add: number, del: number) => (del === 0 && add > 0 ? c.success : add === 0 && del > 0 ? c.error : c.foreground);
  const shownFiles = filesOpen ? result.files.list : result.files.list.slice(0, R.filesShown);
  const hiddenFiles = result.files.list.length - shownFiles.length;
  return (
    <Screen testID="screen-result">
      <Bar title={A.result} subtitle={title} onBack={back} />
      <ScrollView testID="result-detail" contentContainerStyle={st.page}>
        {d && d.happened.length > 0 ? <><SectionTitle title={R.happened} />{lines(d.happened, 'result-happened')}</> : (
          <T style={[TYPE.body, st.pad, { color: c.foreground }]} testID="result-summary">{result.spokenSummary ?? A.noSummary}</T>
        )}
        {d && d.why.length > 0 ? <><SectionTitle title={R.why} />{lines(d.why, 'result-why')}</> : d ? null : (
          <T style={[TYPE.subhead, st.pad, { color: c['muted-foreground'] }]} testID="result-no-detail">{R.detailsMissing}</T>
        )}
        {d && d.notDone.length > 0 ? <><SectionTitle title={R.notDone} />{lines(d.notDone, 'result-notdone')}</> : null}
        {d ? (
          <>
            <SectionTitle title={R.checks} />
            {d.checks.length === 0 ? <T style={[TYPE.subhead, st.pad, { color: c['muted-foreground'] }]} testID="result-checks-none">{R.checksNone}</T> : (
              <View style={st.chips} testID="result-checks">
                {d.checks.map((ch) => (
                  <View key={ch.id} style={[st.chip, { borderColor: ch.ok ? c.success : c.error, backgroundColor: c.card }]} testID={`check-${ch.id}`}>
                    <T style={[TYPE.footnote, { color: ch.ok ? c.success : c['error-foreground'] }]}>{ch.ok ? R.checkPassed : R.checkFailed}</T>
                    <T style={[TYPE.footnote, { color: c.foreground }]}>{ch.label}</T>
                  </View>
                ))}
              </View>
            )}
          </>
        ) : null}
        {result.files.count > 0 ? (
          <>
            <SectionTitle title={`${R.files} · ${result.files.count}`} />
            <Group testID="result-files">
              {shownFiles.map((f, i) => (
                <View key={f.path} style={[st.file, i > 0 ? { borderTopWidth: HAIRLINE, borderTopColor: c.separator } : null]}>
                  <T style={[TYPE.code, st.path, { color: fileTone(f.add, f.del) }]} numberOfLines={1} ellipsizeMode="middle">{f.path}</T>
                  <T style={[TYPE.footnote, { color: f.add > 0 ? c.success : c['muted-foreground'] }]}>+{f.add}</T>
                  <T style={[TYPE.footnote, { color: f.del > 0 ? c.error : c['muted-foreground'] }]}>−{f.del}</T>
                </View>
              ))}
              {hiddenFiles > 0 ? (
                <Pressable accessibilityRole="button" onPress={() => setFilesOpen(true)} testID="result-files-more" style={st.line}>
                  <T style={[TYPE.subhead, { color: c.link }]}>{R.moreFiles(hiddenFiles)}</T>
                </Pressable>
              ) : null}
            </Group>
          </>
        ) : null}
        {worked ? <T style={[TYPE.footnote, st.pad, { color: c['muted-foreground'] }]}>{worked}</T> : null}
        <View style={st.next} testID="result-next">
          <T style={[TYPE.subhead, { color: c['muted-foreground'] }]}>
            {next.kind === 'reply' ? R.nextReply(next.question) : next.kind === 'review' ? R.nextReview : R.nextDone}
          </T>
          {next.kind === 'reply' ? <Btn big kind="primary" label={R.actionReply} onPress={() => go({ name: 'chat', id })} testID="result-reply" /> : null}
          {next.kind === 'review' ? <Btn big kind="primary" label={R.actionReview} onPress={() => go({ name: 'chat', id })} testID="result-review" /> : null}
        </View>
      </ScrollView>
    </Screen>
  );
}

const st = StyleSheet.create({
  page: { paddingBottom: SPACE.xxl },
  pad: { marginHorizontal: SPACE.lg, marginTop: SPACE.sm },
  line: { paddingHorizontal: SPACE.lg, paddingVertical: SPACE.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm, marginHorizontal: SPACE.lg },
  chip: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, minHeight: SPACE.xxl, paddingHorizontal: SPACE.md, borderRadius: SPACE.lg, borderWidth: HAIRLINE },
  file: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.lg, paddingVertical: SPACE.md },
  path: { flex: 1 },
  next: { margin: SPACE.lg, gap: SPACE.sm },
});
