import { useEffect, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { phoneCard, phoneShip, sendFailureAsk, thirdSendAsk, type Connection, type PhoneShip, type PrGlyph } from '@idx/phone-core';
import { REVIEW, SHIP_UI } from '@idx/protocol/config-review';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import type { ChatResult } from '@idx/protocol/schemas';
import { go, useApp } from '../store';
import { loadPr, markFixSent, usePr, usePrs } from '../ship';
import { HAIRLINE, HIT, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { s } from '../ui';
import { ActionRow, Chevron, Press, T, TextButton, type RowAction } from '../kit';
import { Sheet } from './Sheet';
import { RpcNote } from './RpcNote';

const C = REVIEW.copy;
/** A check's state by shape (a ring, a tick, a cross) and always beside its word; colour only backs it up. */
const GLYPH: Record<PrGlyph, string> = { pending: '◌', pass: '✓', fail: '✕', merged: '✓' };

/** The pull request chip: "#894 ✕ Checks failing". The accessible name carries the long word. Header and Done rows use it. */
export function PrChip({ ship, short = true }: { ship: PhoneShip; short?: boolean }) {
  const { c } = useTheme();
  const tone = ship.glyph === 'fail' ? c['danger-text'] : ship.glyph === 'pass' || ship.glyph === 'merged' ? c['ok-text'] : c['muted-foreground'];
  const label = `PR #${ship.number}: ${ship.hover}`;
  return (
    <Press role={(ship.url ? 'link' : 'text') as 'link'} label={label} testID="pr-chip" disabled={!ship.url} hitSlop={SPACE.sm}
      onPress={() => { if (ship.url) void Linking.openURL(ship.url); }} style={[st.chip, { backgroundColor: c.muted, minHeight: 44 }]}>
      <T style={[TYPE.footnote, TYPE.num, SEMIBOLD, { color: c['foreground-strong'] }]}>#{ship.number}</T>
      {ship.glyph ? <T style={[TYPE.footnote, SEMIBOLD, { color: tone }]} testID="check-glyph" accessibilityElementsHidden importantForAccessibility="no">{GLYPH[ship.glyph]}</T> : null}
      {short ? <T style={[TYPE.footnote, { color: ship.glyph === 'fail' ? c['danger-text'] : c['muted-foreground'] }]} numberOfLines={1}>{ship.short}</T> : null}
    </Press>
  );
}

/** The chip as one line of text for a list row: "#894 ✕ Checks failing". */
export const prLine = (ship: PhoneShip): string => `#${ship.number}${ship.glyph ? ` ${GLYPH[ship.glyph]}` : ''} ${ship.short}`;

/** Reads the chat's pull request once when it opens and again when a turn ends; after that the Mac's `pr` event moves it. */
export function useChatPr(conn: Connection, id: string, working: boolean): void {
  const online = useApp((x) => x.conn === 'online');
  useEffect(() => { if (online && !working) void loadPr(conn, id); }, [conn, id, online, working]);
}

type Step = 'closed' | 'loading' | 'ask' | 'third' | 'sending';

/**
 * IDX-1166 (lane F): the turn-end card on the iPhone app, read only. Head and file rows (each opens that file's change), the pull
 * request state with its glyph and word, and the one thing a phone may do about it: send the failing checks to the agent (a message).
 * Commit, push, open pull request, revert, accept and undo stay on the Mac. Same words as the Mac and the web phone app.
 */
/** The last turn's result (files, summary id) once the chat is quiet. The chat reads it for its Changes line; the card reads its own when none is given. */
export function useChatResult(conn: Connection, id: string, working: boolean, enabled = true): ChatResult | null {
  const online = useApp((x) => x.conn === 'online');
  const [result, setResult] = useState<ChatResult | null>(null);
  useEffect(() => {
    if (!enabled || !online || working) return undefined;
    let live = true;
    void conn.call('session.result', { id }).then((r) => { if (live) setResult(r); }, () => { if (live) setResult(null); });
    return () => { live = false; };
  }, [conn, id, online, working, enabled]);
  return result;
}

export function ShipCard({ id, conn, working, compact, result: given, noHead }: { id: string; conn: Connection; working: boolean; /** A request waits below: one quiet line that opens the changes, never a card above the request. */ compact?: boolean; /** The chat already read the result: do not read it twice. */ result?: ChatResult | null; /** The thread's work line already says what changed: show the files, not a second head. */ noHead?: boolean }) {
  const { c } = useTheme();
  const online = useApp((x) => x.conn === 'online');
  const own = useChatResult(conn, id, working, given === undefined);
  const result = given !== undefined ? given : own;
  const { pr, checks } = usePr(id);
  const sentAt = usePrs((x) => x.fixSentAt[id]);
  const card = result ? phoneCard(result) : null;
  const ship = pr ? phoneShip(pr, checks) : null;
  if (working || (!card && !ship)) return null;
  const fixing = sentAt !== undefined && Date.now() - sentAt < SHIP_UI.fixTickMs;
  const openChanges = result?.summaryId && result.files.diff ? (path?: string) => go({ name: 'changes', id, summaryId: result.summaryId!, ...(path ? { path } : {}) }) : undefined;
  if (compact && card) {
    return (
      <Press label={`${card.head}, +${card.add} −${card.del}`} onPress={() => openChanges?.()} disabled={!openChanges} testID="turn-end-card" hitSlop={0}
        style={st.line}>
        <T style={[TYPE.secondary, s.shrink, { color: c['ink-2'] }]} numberOfLines={1} testID="ship-head">{card.head}</T>
        <T style={[TYPE.footnote, TYPE.num, { color: c['ok-text'] }]} testID="ship-counts">+{card.add} <T style={[TYPE.footnote, TYPE.num, { color: c['danger-text'] }]}>−{card.del}</T></T>
        <View style={s.grow} />
        {openChanges ? <Chevron color={c['ink-3']} dir="right" size={SPACE.md} /> : null}
      </Press>
    );
  }
  return (
    <View style={st.card} testID="turn-end-card" accessibilityLabel={card?.head ?? C.tabLabel}>
      {card ? (
        <>
          {noHead ? null : <View style={st.head}>
            <T style={[TYPE.secondary, { color: c['ink-2'] }]} testID="ship-head">{card.head}</T>
            <T style={[TYPE.meta, TYPE.num, { color: c['ok-text'] }]} testID="ship-counts">+{card.add} <T style={[TYPE.meta, TYPE.num, { color: c['danger-text'] }]}>{`\u2212${card.del}`}</T></T>
            {card.large ? <T style={[TYPE.meta, st.large, { color: c['ink-3'] }]}>{C.card.large}</T> : null}
          </View>}
          {/* A file's row opens that file's change; "N more files" opens them all. */}
          <View testID="result-files">
            {card.files.map((f) => (
              <Press key={f.path} label={`${PHONE_INBOX.result.seeChanges}, ${f.path}`} onPress={() => openChanges?.(f.path)} disabled={!openChanges} testID={`ship-file-${f.path}`} hitSlop={0} style={st.file}>
                <View style={s.grow}>
                  <T style={[TYPE.secondary, { color: c['foreground-strong'] }]} numberOfLines={1} ellipsizeMode="middle" cutOk>{f.name}</T>
                  {f.dir ? <T style={[TYPE.meta, { color: c['ink-3'] }]} numberOfLines={1} ellipsizeMode="middle" cutOk>{f.dir}</T> : null}
                </View>
                <T style={[TYPE.meta, TYPE.num, { color: c['ok-text'] }]}>+{f.add}</T>
                <T style={[TYPE.meta, TYPE.num, { color: c['danger-text'] }]}>{`\u2212${f.del}`}</T>
                {openChanges ? <Chevron color={c['ink-3']} dir="right" size={SPACE.md} /> : null}
              </Press>
            ))}
          </View>
          {card.more > 0 ? (openChanges
            ? <TextButton label={`${card.more} ${C.card.moreFiles}`} onPress={() => openChanges()} testID="ship-more" />
            : <T style={[TYPE.meta, { color: c['ink-3'] }]} testID="ship-more">{card.more} {C.card.moreFiles}</T>) : null}
        </>
      ) : null}
      {ship ? (
        <View style={st.row} testID="ship-row">
          {ship.glyph ? <T style={[TYPE.secondary, SEMIBOLD, { color: ship.glyph === 'fail' ? c['danger-text'] : ship.glyph === 'pass' ? c['ok-text'] : c['ink-2'] }]} testID="ship-glyph" accessibilityElementsHidden>{GLYPH[ship.glyph]}</T> : null}
          <T style={[TYPE.secondary, s.grow, { color: ship.kind === 'failing' ? c['danger-text'] : c['ink-2'] }]}>{ship.text}</T>
        </View>
      ) : null}
      {fixing ? <T style={[TYPE.meta, { color: c['ink-3'] }]} testID="fix-sent">{C.fixSent('now')}</T> : null}
      <ShipActions id={id} conn={conn} online={online} ship={ship} />
    </View>
  );
}

/**
 * "Send failure to agent": a sheet with Not now left of the send and the text the agent gets behind a fold. From the 3rd send for one pull
 * request the Mac refuses until asked ("The agent has tried 3 times on this PR. Send again?", Medium risk) and the sheet asks again.
 */
function ShipActions({ id, conn, online, ship }: { id: string; conn: Connection; online: boolean; ship: PhoneShip | null }) {
  const leading: RowAction[] = [];
  // IDX-1529: no Re-run failed checks: `pr.rerunFailed` is on the phone's never-call list, so the Mac refused every tap (silently here).
  if (ship?.url && (ship.kind === 'pending' || ship.kind === 'passing' || ship.kind === 'none')) {
    leading.push({ id: 'open', label: C.card.openPr, testID: 'open-pr', onPress: () => void Linking.openURL(ship.url!) });
  }
  if (ship?.canSendFailure) return <SendFailure id={id} conn={conn} disabled={!online} leading={leading} />;
  if (leading.length === 0) return null;
  return <ActionRow testID="ship-actions" actions={leading} />;
}

function SendFailure({ id, conn, disabled, leading }: { id: string; conn: Connection; disabled: boolean; leading: readonly RowAction[] }) {
  const { c } = useTheme();
  const [step, setStep] = useState<Step>('closed');
  const [report, setReport] = useState<string | null>(null);
  const [folded, setFolded] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [third, setThird] = useState<number | null>(null);
  useEffect(() => {
    if (step !== 'loading') return undefined;
    let live = true;
    conn.call('pr.failureReport', { sessionId: id }).then((r) => { if (live) { setReport(r.text); setStep(third !== null ? 'third' : 'ask'); } }, (e: unknown) => { if (live) { setError(e instanceof Error ? e.message : String(e)); setStep(third !== null ? 'third' : 'ask'); } });
    return () => { live = false; };
  }, [conn, id, step, third]);
  const close = () => { setStep('closed'); setError(null); setThird(null); setReport(null); setFolded(true); };
  const send = async (confirmThird: boolean) => {
    setStep('sending');
    setError(null);
    try {
      await conn.call('pr.sendFailure', { sessionId: id, ...(confirmThird ? { confirmThird: true } : {}) });
      markFixSent(id);
      close();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const n = thirdSendAsk(msg);
      if (n !== null) { setThird(n); setStep('third'); return; }
      setError(msg);
      setStep('ask');
    }
  };
  // IDX-1354: as on the Mac, the first and second send are one press. Only when the Mac refuses a further send (the loop guard) does the sheet open,
  // with the report and the count, to ask; a send that fails for another reason opens it too, with the error and Send again.
  const [quick, setQuick] = useState(false);
  const sendNow = async () => {
    if (quick) return;
    setQuick(true);
    setError(null);
    try {
      await conn.call('pr.sendFailure', { sessionId: id });
      markFixSent(id);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const n = thirdSendAsk(msg);
      if (n !== null) setThird(n); else setError(msg);
      setStep('loading');
    } finally {
      setQuick(false);
    }
  };
  const ask = sendFailureAsk(third ?? 1);
  return (
    <>
      <ActionRow testID="ship-actions" actions={[...leading, { id: 'send', label: C.card.sendFailure, testID: 'send-failure', primary: true, variant: 'primary', disabled: disabled || quick, onPress: () => void sendNow() }]} />
      <Sheet visible={step !== 'closed'} onClose={close} testID="send-failure-sheet">
        <T style={[TYPE.title3, { color: c['foreground-strong'] }]}>{step === 'third' && third !== null ? C.thirdSend(third) : SHIP_UI.sendFixHead}</T>
        {step === 'third' ? <T style={[TYPE.subhead, SEMIBOLD, { color: c['attn-text'] }]} testID="risk-word">{ask.word}</T> : null}
        <T style={[TYPE.body, { color: c['muted-foreground'] }]}>{SHIP_UI.sendFixWhat}</T>
        {step === 'loading' ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{SHIP_UI.loading}</T> : null}
        {report ? (
          <View>
            <Press state={{ expanded: !folded }} label={C.whatAgentGets} onPress={() => setFolded((f) => !f)} testID="failure-report-toggle" style={{ minHeight: 44, justifyContent: 'center' }}>
              <T style={[TYPE.subhead, { color: c.foreground, textDecorationLine: 'underline' }]}>{C.whatAgentGets}</T>
            </Press>
            {folded ? null : <View style={[st.report, { backgroundColor: c.well, borderColor: c['well-border'] }]}><T style={[TYPE.code, { color: c['well-foreground'] }]} testID="failure-report" selectable>{report}</T></View>}
          </View>
        ) : null}
        {error ? <RpcNote raw={error} testID="send-failure-error" /> : null}
        <ActionRow testID="send-failure-actions" actions={[
          { id: 'cancel', label: C.notNow, testID: 'send-failure-cancel', onPress: close },
          { id: 'go', label: C.card.sendFailure, testID: 'send-failure-go', primary: true, variant: 'primary', disabled: step === 'loading' || step === 'sending' || report === null, onPress: () => void send(step === 'third') },
        ]} />
      </Sheet>
    </>
  );
}

const st = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, minHeight: SPACE.xxl - SPACE.xs, paddingHorizontal: SPACE.md, borderRadius: RADIUS.pill, maxWidth: '100%' },
  /** Quiet rows on the page, no box: the turn's files and its pull request. */
  card: { gap: SPACE.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT - SPACE.xs },
  head: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: SPACE.sm },
  large: { marginLeft: 'auto' },
  file: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT, paddingVertical: SPACE.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT - SPACE.xs },
  report: { borderWidth: HAIRLINE, borderRadius: RADIUS.code, padding: SPACE.md },
});
