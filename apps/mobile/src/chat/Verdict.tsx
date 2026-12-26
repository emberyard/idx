import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { phoneCard, type Connection } from '@idx/phone-core';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { WORDS } from '@idx/protocol/config';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import type { ChatResult } from '@idx/protocol/schemas';
import { PHONE_GRID } from '@idx/tokens';
import { addToDraft } from '../drafts';
import { go } from '../store';
import { HIT, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { s } from '../ui';
import { Chevron, Icon, Press, RailBlock, T, TextButton } from '../kit';
import { focusBox } from './boxFocus';
import { ReviewActions, useReviewRest, useReviewing } from './WalkBar';

const V = PHONE_WORK.copy.verdict;
const C = CALM_SCREEN.copy;

/**
 * ticket 1904, 2038: did it work? One block at the end of the last reply: which checks ran and how each ended (a failed one can be asked to be fixed),
 * what changed, then Mark reviewed on the last one. The pull request is in This chat. All read from the Mac's stored rows by rules, never a
 * model. What the agent said itself stands in the answer above and is not repeated. A row with nothing to say is not drawn.
 */
export const Verdict = memo(function Verdict({ id, conn, result, tests, carded = false, boxless = false }: { id: string; conn: Connection; result: ChatResult | null; /** What the failed test run says about itself, in place of "Tests failed". */ tests?: { checkId: string; line: string } | null | undefined; /** The stopped run's card stands under this and has its own way to ask for a fix. */ carded?: boolean | undefined; /** No message box now: nothing can be written into it. */ boxless?: boolean | undefined }) {
  const { c } = useTheme();
  // With more to judge, the walk's row stands on the message box (`WalkBar`); the last one is a quiet button here.
  const judging = useReviewing(id);
  const rest = useReviewRest(id);
  const reviewing = judging && rest === 0;
  const checks = result?.detail?.checks ?? [];
  const unproven = result?.detail?.unproven ?? [];
  const files = result ? phoneCard(result) : null;
  const summaryId = result?.summaryId && result.files.diff ? result.summaryId : null;
  // A run that stopped with an error says so itself; "No check ran" adds nothing to it.
  const noCheck = !!result?.detail && result.outcome !== 'failed' && result.files.count > 0 && checks.length === 0 && unproven.length === 0;
  const lines = checks.length > 0 || unproven.length > 0 || noCheck;
  if (!lines && !files && !reviewing) return null;
  const failed = checks.filter((k) => !k.ok);
  const firstFailed = failed[0]?.id;
  const said = (k: { id: string; label: string; ok: boolean }): string => (k.ok ? C.checkOk(k.label) : tests?.checkId === k.id ? tests.line : C.checkFailed(k.label));
  // One button for every failed check, and the words name them.
  const fix = () => { addToDraft(id, C.fixText(failed.map((k) => k.label).join(', '))); focusBox(id); };
  return (
    <View style={st.block} testID="verdict">
      {lines || files ? (
        <RailBlock>
          {lines ? (
            <View testID="verdict-checks">
              {checks.map((k) => (
                <View key={k.id} style={st.check}>
                  <View style={st.said} accessible accessibilityLabel={said(k)} testID={`verdict-check-${k.id}`}>
                    <Icon name={k.ok ? 'check' : 'x'} color={k.ok ? c['ok-text'] : c['danger-text']} size={SPACE.lg} />
                    <T style={[TYPE.secondary, s.shrink, { color: k.ok ? c['ok-text'] : c['danger-text'] }]}>{said(k)}</T>
                  </View>
                  {k.id === firstFailed && !boxless && !carded ? <TextButton plain label={WORDS.result.askToFix} accessibilityLabel={`${WORDS.result.askToFix}. ${WORDS.result.askToFixHelp}`} onPress={fix} testID="verdict-ask-fix" /> : null}
                </View>
              ))}
              {unproven.map((k) => <T key={k.id} testID={`verdict-check-${k.id}`} style={[TYPE.secondary, st.check, { color: c['ink-2'] }]}>{C.checkUnproven(k.label, k.state)}</T>)}
              {noCheck ? <T testID="verdict-no-check" style={[TYPE.secondary, st.check, { color: c['ink-2'] }]}>{C.noCheck}</T> : null}
            </View>
          ) : null}
          {files ? (
            <Press label={`${V.files}, ${files.head}, +${files.add} \u2212${files.del}`} onPress={() => { if (summaryId) go({ name: 'changes', id, summaryId }); }} disabled={!summaryId} testID="verdict-files" hitSlop={0} style={[st.door, lines ? null : st.doorFirst, { backgroundColor: c.fill }]}>
              <T style={[TYPE.secondary, s.grow, { color: c.foreground }]}>
                {files.head}<T style={[TYPE.meta, TYPE.num, { color: c['ok-text'] }]}>{`  +${files.add}`}</T><T style={[TYPE.meta, TYPE.num, { color: c['danger-text'] }]}>{` \u2212${files.del}`}</T>
              </T>
              {summaryId ? <Chevron color={c['ink-3']} dir="right" size={SPACE.lg} /> : null}
            </Press>
          ) : null}
        </RailBlock>
      ) : null}
      {reviewing ? <ReviewActions id={id} conn={conn} /> : null}
    </View>
  );
});

const st = StyleSheet.create({
  block: { gap: PHONE_GRID.gap },
  check: { minHeight: SPACE.xxl, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: PHONE_GRID.gap },
  said: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm - SPACE.xs / 2 },
  /** With no check line above it, the files row keeps its own touch target clear of the work line's. */
  doorFirst: { marginTop: SPACE.md },
  door: { minHeight: PHONE_GRID.buttonTall, marginTop: SPACE.xs, borderRadius: RADIUS.control, flexDirection: 'row', alignItems: 'center', gap: PHONE_GRID.gap, paddingHorizontal: SPACE.md, minWidth: HIT },
});
