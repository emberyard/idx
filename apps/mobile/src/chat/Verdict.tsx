import { memo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { phoneCard, phoneShip, type Connection } from '@idx/phone-core';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { PRODUCT_NAME } from '@idx/protocol/config';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import type { ChatResult } from '@idx/protocol/schemas';
import { go } from '../store';
import { HAIRLINE, HIT, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { s } from '../ui';
import { usePr } from '../ship';
import { Button, Chevron, Icon, Lift, Press, T } from '../kit';
import { focusBox } from './boxFocus';
import { PrRow } from './ShipCard';
import { ReviewActions, useReviewing } from './WalkBar';

const V = PHONE_WORK.copy.verdict;
const C = CALM_SCREEN.copy;

/**
 * ticket 1904: did it work? One card at the end of the last reply (ticket 2024). First what the Mac saw (which checks ran and how each ended, what
 * changed, the pull request), then what the agent says (what it did not do, the question it ended on), then Skip and Done while it is being judged. All
 * read from the Mac's stored rows by rules, never a model. A row with nothing to say is not drawn; nothing to say or do, no card.
 */
export const Verdict = memo(function Verdict({ id, conn, result, brief = false }: { id: string; conn: Connection; result: ChatResult | null; /** The whole answer stands right above the card: what it says itself is not repeated here. */ brief?: boolean }) {
  const { c } = useTheme();
  const reviewing = useReviewing(id);
  const { pr, checks: prChecks } = usePr(id);
  const ship = pr ? phoneShip(pr, prChecks) : null;
  const checks = result?.detail?.checks ?? [];
  const unproven = result?.detail?.unproven ?? [];
  const notDone = brief ? [] : result?.detail?.notDone ?? [];
  const question = brief ? null : result?.detail?.question ?? null;
  const files = result ? phoneCard(result) : null;
  const summaryId = result?.summaryId && result.files.diff ? result.summaryId : null;
  const rows: React.ReactNode[] = [];
  const noCheck = !!result?.detail && result.files.count > 0 && checks.length === 0 && unproven.length === 0;
  if (checks.length > 0 || unproven.length > 0 || noCheck) rows.push(
    <View key="checks" style={[st.row, st.checks]} testID="verdict-checks">
      {checks.map((k) => (
        <View key={k.id} style={st.check} accessible accessibilityLabel={k.ok ? C.checkOk(k.label) : C.checkFailed(k.label)} testID={`verdict-check-${k.id}`}>
          <Icon name={k.ok ? 'check' : 'x'} color={k.ok ? c['ok-text'] : c['danger-text']} size={SPACE.lg - SPACE.xs / 2} />
          <T style={[TYPE.secondary, { color: k.ok ? c.foreground : c['danger-text'] }]}>{k.ok ? C.checkOk(k.label) : C.checkFailed(k.label)}</T>
        </View>
      ))}
      {unproven.map((k) => <T key={k.id} testID={`verdict-check-${k.id}`} style={[TYPE.secondary, { color: c['ink-2'] }]}>{C.checkUnproven(k.label, k.state)}</T>)}
      {noCheck ? <T testID="verdict-no-check" style={[TYPE.secondary, { color: c['ink-2'] }]}>{C.noCheck}</T> : null}
    </View>);
  if (files) rows.push(
    <Press key="files" label={`${V.files}, ${files.head}, +${files.add} \u2212${files.del}`} onPress={() => { if (summaryId) go({ name: 'changes', id, summaryId }); }} disabled={!summaryId} testID="verdict-files" hitSlop={0} style={st.row}>
      <T style={[TYPE.secondary, s.grow, { color: c.foreground }]}>
        {files.head}<T style={[TYPE.secondary, TYPE.num, { color: c['ok-text'] }]}>{`  +${files.add}`}</T><T style={[TYPE.secondary, TYPE.num, { color: c['danger-text'] }]}>{` \u2212${files.del}`}</T>
      </T>
      {summaryId ? <Chevron color={c['ink-3']} dir="right" size={SPACE.md} /> : null}
    </Press>);
  if (ship) rows.push(<PrRow key="pr" id={id} conn={conn} ship={ship} />);
  // What was checked stands first, under its own name; the agent's own sentences come after, under theirs.
  const said: React.ReactNode[] = [];
  if (notDone.length > 0) said.push(<Said key="notdone" head={V.notDone} text={notDone.join(notDone.length > 1 ? '\n' : '')} testID="verdict-notdone" />);
  if (question) said.push(
    <View key="asks" style={st.asks}>
      <Said head={V.asks} text={question} testID="verdict-asks" />
      <Button label={V.reply} accessibilityHint={question} onPress={() => focusBox(id)} testID="verdict-reply" style={st.reply} />
    </View>);
  if (rows.length === 0 && said.length === 0 && !reviewing) return null;
  const part = (title: string, list: React.ReactNode[], testID: string) => (list.length === 0 ? null : (
    <View testID={testID}>
      <T style={[TYPE.metaStrong, st.cap, { color: c['ink-3'] }]} accessibilityRole="header">{title}</T>
      {list.map((r, i) => <View key={i}>{i > 0 ? <View style={[st.line, { backgroundColor: c.hairline }]} /> : null}{r}</View>)}
    </View>
  ));
  return (
    <Lift radius={RADIUS.groupCard} innerStyle={st.card} testID="verdict">
      {part(V.saw(PRODUCT_NAME), rows, 'verdict-saw')}
      {part(V.says, said, 'verdict-says')}
      {reviewing ? <View>{rows.length + said.length > 0 ? <View style={[st.line, { backgroundColor: c.hairline }]} /> : null}<ReviewActions id={id} conn={conn} /></View> : null}
    </Lift>
  );
});

/** "Not done: the OG image still uses the old crop." Two lines; a tap shows all of it. */
function Said({ head, text, testID }: { head: string; text: string; testID: string }) {
  const { c } = useTheme();
  const [all, setAll] = useState(false);
  const [cut, setCut] = useState(false);
  return (
    <Press onPress={() => setAll((x) => !x)} disabled={!cut && !all} label={`${head}: ${text}`} hint={cut && !all ? V.showAll : undefined} state={cut || all ? { expanded: all } : {}} testID={testID} hitSlop={0} style={st.said}>
      <T style={[TYPE.secondary, { color: c.foreground }]} {...(all ? {} : { numberOfLines: PHONE_WORK.verdictLines })} cutOk
        onTextLayout={(e) => { if (!all) setCut(e.nativeEvent.lines.length >= PHONE_WORK.verdictLines && e.nativeEvent.lines.map((l) => l.text).join('').trimEnd().length < `${head}: ${text}`.trimEnd().length); }}>
        <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{`${head}: `}</T>{text}
      </T>
    </Press>
  );
}

const st = StyleSheet.create({
  /** 16 pt inside; a row's own 44 pt gives the room above and below. */
  card: { paddingHorizontal: SPACE.lg, paddingVertical: SPACE.xs },
  cap: { paddingTop: SPACE.sm },
  line: { height: HAIRLINE },
  row: { minHeight: HIT, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  checks: { flexWrap: 'wrap', columnGap: SPACE.lg, rowGap: SPACE.xs, paddingVertical: SPACE.xs },
  check: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs + SPACE.xs / 2 },
  said: { flexGrow: 1, flexShrink: 1, minHeight: HIT, justifyContent: 'center', paddingVertical: SPACE.sm },
  asks: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  reply: { flexShrink: 0 },
});
