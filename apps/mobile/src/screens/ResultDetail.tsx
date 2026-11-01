import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { nextAction, type Connection } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import type { ChatResult } from '@idx/protocol/schemas';
import { go, useApp } from '../store';
import { SPACE, TYPE, useTheme } from '../theme';
import { Bar, Btn, EmptyState, Group, Screen, SectionTitle, T } from '../ui';

const A = PHONE_REMOTE.app;
const R = PHONE_REMOTE.v2.result;
const N = PHONE_REMOTE.native.copy;

/**
 * IDX-746: the finished answer as a story (lab screen 7 A). Always on. `session.result` with `detail: true` (already on the phone
 * allow-list). A Mac that sends no detail keeps the short summary. Reply opens the chat. See changes opens the chat too: the native
 * app has no file diff yet.
 */
export function ResultDetailScreen({ conn, id }: { conn: Connection; id: string }) {
  const { c } = useTheme();
  const session = useApp((x) => x.sessions[id]);
  const [result, setResult] = useState<ChatResult | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void conn.call('session.result', { id, detail: true }).then((r) => { if (live) setResult(r); }, () => { if (live) setResult(null); });
    return () => { live = false; };
  }, [conn, id]);

  const title = session?.title || GLOSSARY.newChat;
  if (result === undefined) {
    return (
      <Screen testID="screen-result">
        <Bar title={A.result} onBack={() => go({ name: 'results' })} backLabel={N.results} />
        <EmptyState title={R.detailsLoading} busy testID="result-loading" />
      </Screen>
    );
  }
  if (!result) {
    return (
      <Screen testID="screen-result">
        <Bar title={A.result} onBack={() => go({ name: 'results' })} backLabel={N.results} />
        <EmptyState title={R.detailsMissing} testID="result-missing" />
      </Screen>
    );
  }
  const d = result.detail;
  const next = nextAction(result);
  const worked = result.workedMs !== null ? A.worked(Math.round(result.workedMs / UNITS.secondMs), result.steps ?? 0) : null;
  const lines = (items: readonly string[], testID: string) => (
    items.length === 0 ? null : (
      <Group testID={testID}>
        {items.map((x, i) => <T key={x} style={[TYPE.subhead, st.line, i > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.separator } : null, { color: c.foreground }]}>{x}</T>)}
      </Group>
    )
  );
  return (
    <Screen testID="screen-result">
      <Bar title={A.result} subtitle={title} onBack={() => go({ name: 'results' })} backLabel={N.results} />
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
              <Group testID="result-checks">
                {d.checks.map((ch) => (
                  <T key={ch.id} style={[TYPE.subhead, st.line, { color: ch.ok ? c.foreground : c['error-foreground'] }]} testID={`check-${ch.id}`}>
                    {ch.ok ? R.checkPassed : R.checkFailed} · {ch.label}
                  </T>
                ))}
              </Group>
            )}
          </>
        ) : null}
        {result.files.count > 0 ? (
          <>
            <SectionTitle title={`${R.files} · ${result.files.count}`} />
            <Group testID="result-files">
              {result.files.list.map((f) => (
                <T key={f.path} style={[TYPE.footnote, st.line, { color: c.foreground }]}>{f.path}  +{f.add} −{f.del}</T>
              ))}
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
  next: { margin: SPACE.lg, gap: SPACE.sm },
});
