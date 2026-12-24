import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { nextAction, type Connection } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import type { ChatResult } from '@idx/protocol/schemas';
import { back, go, useApp } from '../store';
import { HAIRLINE, SPACE, TYPE, useTheme } from '../theme';
import { ConnectionLine, Screen } from '../ui';
import { useShotFocus } from '../shotFixture';
import { Button, EmptyState, Grouped, NavBar, Row, Section, Skeleton, T, TextButton } from '../kit';
import { useProbe } from '../probe';

const A = PHONE_REMOTE.app;
const R = PHONE_REMOTE.v2.result;
const W = PHONE_INBOX.result;

/** Opens the chat with the keyboard up (the message box takes its focus from this flag as it mounts). */
function reply(id: string): void {
  useShotFocus.setState({ focus: true });
  go({ name: 'chat', id });
  setTimeout(() => useShotFocus.setState({ focus: false }), PHONE_INBOX.replyFocusMs);
}

/**
 * IDX-746: the finished answer as a story (lab screen 7 A). Always on. `session.result` with `detail: true` (already on the phone
 * allow-list). A Mac that sends no detail keeps the short summary. Ticket 1899: Reply and Read full answer are always there, See
 * changes and each file row open the changes, and a failed read can be tried again.
 */
export function ResultDetailScreen({ conn, id }: { conn: Connection; id: string }) {
  const viewport = useProbe('viewport', 'result-list', 'result');
  const { c } = useTheme();
  const session = useApp((x) => x.sessions[id]);
  const [result, setResult] = useState<ChatResult | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const native = useApp((x) => x.nativeChrome);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const state = useApp((x) => x.conn);
  const online = state === 'online';
  // A result already on screen stays while it is read again.
  const load = useCallback(() => {
    setFailed(false);
    setResult((cur) => cur ?? undefined);
    void conn.call('session.result', { id, detail: true }).then((r) => { if (live.current) setResult(r); }, () => { if (live.current) { setFailed(true); setResult((cur) => cur ?? null); } });
  }, [conn, id]);
  // Read when the Mac is there, and again each time it comes back.
  useEffect(() => { if (online) load(); }, [load, online]);

  const title = session?.title || GLOSSARY.newChat;
  const edges = native ? (['left', 'right', 'bottom'] as const) : (['top', 'left', 'right', 'bottom'] as const);
  const bar = native ? null : <NavBar title={A.result} onBack={back} backLabel={A.back} />;
  // While the Mac is being reached this is loading, not a failure.
  if (result === undefined || (!result && !online && state !== 'offline')) {
    return (
      <Screen testID="screen-result" edges={[...edges]}>
        {bar}
        <ConnectionLine />
        {state === 'offline' ? <EmptyState title={PHONE_NATIVE.inbox.offlineTitle} testID="result-offline" /> : <Skeleton testID="result-loading" />}
      </Screen>
    );
  }
  if (!result) {
    return (
      <Screen testID="screen-result" edges={[...edges]}>
        {bar}
        <ConnectionLine />
        <EmptyState title={failed ? W.failed : R.detailsMissing} actionLabel={W.retry} onAction={load} testID="result-missing" />
      </Screen>
    );
  }
  const d = result.detail;
  const next = nextAction(result);
  const worked = result.workedMs !== null ? A.worked(Math.round(result.workedMs / UNITS.secondMs), result.steps ?? 0) : null;
  const lines = (items: readonly string[], testID: string) => (
    items.length === 0 ? null : (
      <Grouped testID={testID}>
        {items.map((x, i) => (
          <Row key={x} variant="setting" first={i === 0} testID={`${testID}-${i}`}>
            <T style={[TYPE.secondary, { color: c.foreground }]}>{x}</T>
          </Row>
        ))}
      </Grouped>
    )
  );
  const fileTone = (add: number, del: number) => (del === 0 && add > 0 ? c['ok-text'] : add === 0 && del > 0 ? c['danger-text'] : c.foreground);
  const shownFiles = filesOpen ? result.files.list : result.files.list.slice(0, R.filesShown);
  const hiddenFiles = result.files.list.length - shownFiles.length;
  const changes = result.summaryId && result.files.diff && result.files.count > 0 ? result.summaryId : null;
  const openChanges = (path?: string) => { if (changes) go({ name: 'changes', id, summaryId: changes, ...(path ? { path } : {}) }); };
  return (
    <Screen testID="screen-result" edges={[...edges]}>
      {bar}
      <ConnectionLine />
      <ScrollView ref={viewport} testID="result-detail" contentContainerStyle={st.page} contentInsetAdjustmentBehavior="automatic">
        <T style={[TYPE.title3, st.pad, { color: c['foreground-strong'] }]} accessibilityRole="header">{title}</T>
        {d && d.happened.length > 0 ? <Section first title={R.happened}>{lines(d.happened, 'result-happened')}</Section> : (
          <T style={[TYPE.reading, st.pad, { color: c.foreground }]} testID="result-summary">{result.spokenSummary ?? PHONE_WEB.copy.noMessage}</T>
        )}
        {d && d.why.length > 0 ? <Section title={R.why}>{lines(d.why, 'result-why')}</Section> : d ? null : (
          <T style={[TYPE.secondary, st.pad, { color: c['ink-2'] }]} testID="result-no-detail">{R.detailsMissing}</T>
        )}
        {d && d.notDone.length > 0 ? <Section title={R.notDone}>{lines(d.notDone, 'result-notdone')}</Section> : null}
        {d ? (
          <Section title={R.checks}>
            {d.checks.length === 0 ? <T style={[TYPE.secondary, st.pad, { color: c['ink-2'] }]} testID="result-checks-none">{R.checksNone}</T> : (
              <Grouped testID="result-checks">
                {d.checks.map((ch, i) => (
                  <Row key={ch.id} variant="setting" first={i === 0} testID={`check-${ch.id}`}>
                    <T style={[TYPE.secondary, { color: ch.ok ? c['ok-text'] : c['danger-text'] }]}>{`${ch.ok ? R.checkPassed : R.checkFailed} ${ch.label}`}</T>
                  </Row>
                ))}
              </Grouped>
            )}
          </Section>
        ) : null}
        {result.files.count > 0 ? (
          <Section title={`${R.files} \u00b7 ${result.files.count}`}>
            <Grouped testID="result-files">
              {shownFiles.map((f, i) => (
                <Row key={f.path} variant={changes ? 'nav' : 'setting'} first={i === 0} testID={`result-file-${i}`} {...(changes ? { onPress: () => openChanges(f.path), accessibilityLabel: f.path } : {})}>
                  <View style={st.file}>
                    <T style={[TYPE.code, st.path, { color: fileTone(f.add, f.del) }]} numberOfLines={1} ellipsizeMode="middle" cutOk>{f.path}</T>
                    <T style={[TYPE.meta, TYPE.num, { color: f.add > 0 ? c['ok-text'] : c['ink-3'] }]}>+{f.add}</T>
                    <T style={[TYPE.meta, TYPE.num, { color: f.del > 0 ? c['danger-text'] : c['ink-3'] }]}>{`\u2212${f.del}`}</T>
                  </View>
                </Row>
              ))}
              {hiddenFiles > 0 ? (
                <Row variant="setting" testID="result-files-more-row"><TextButton label={R.moreFiles(hiddenFiles)} onPress={() => setFilesOpen(true)} testID="result-files-more" /></Row>
              ) : null}
            </Grouped>
          </Section>
        ) : null}
        {worked ? <T style={[TYPE.meta, st.pad, { color: c['ink-3'] }]}>{worked}</T> : null}
        <T style={[TYPE.secondary, st.pad, st.next, { color: c['ink-2'] }]} testID="result-next">
          {next.kind === 'reply' ? R.nextReply(next.question) : next.kind === 'review' ? R.nextReview : R.nextDone}
        </T>
      </ScrollView>
      <View style={[st.actions, { borderTopColor: c.hairline, backgroundColor: c.background }]}>
        <View style={st.buttons}>
          <Button size="big" variant={changes && next.kind === 'review' ? 'secondary' : 'primary'} label={W.reply} onPress={() => reply(id)} testID="result-reply" style={st.button} />
          {changes ? <Button size="big" variant={next.kind === 'review' ? 'primary' : 'secondary'} label={W.seeChanges} onPress={() => openChanges()} testID="result-review" style={st.button} /> : null}
        </View>
        <Button variant="quiet" label={W.readAll} onPress={() => go({ name: 'chat', id })} testID="result-read-all" />
      </View>
    </Screen>
  );
}

const st = StyleSheet.create({
  page: { paddingBottom: SPACE.xl },
  pad: { marginHorizontal: SPACE.lg, marginTop: SPACE.sm },
  next: { marginTop: SPACE.xl },
  file: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  path: { flex: 1 },
  actions: { paddingHorizontal: SPACE.lg, paddingTop: SPACE.md, paddingBottom: SPACE.sm, borderTopWidth: HAIRLINE, gap: SPACE.xs },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm },
  button: { flexGrow: 1 },
});
