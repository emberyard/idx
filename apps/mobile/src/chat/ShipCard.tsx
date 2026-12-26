import { useEffect, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { sendFailureAsk, thirdSendAsk, type Connection, type PhoneShip, type PrGlyph } from '@idx/phone-core';
import { REVIEW, SHIP_UI } from '@idx/protocol/config-review';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_GRID } from '@idx/tokens';
import { AGENT_CHOICE_LABEL } from '@idx/protocol/config';
import type { ChatResult } from '@idx/protocol/schemas';
import { useApp } from '../store';
import { loadPr, markFixSent, usePrs } from '../ship';
import { HAIRLINE, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { s } from '../ui';
import { Button, Chevron, Press, T } from '../kit';
import { Sheet } from '../kit';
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
export function useChatPr(conn: Connection, id: string, working: boolean, on: boolean): void {
  const online = useApp((x) => x.conn === 'online');
  useEffect(() => { if (on && online && !working) void loadPr(conn, id); }, [conn, id, online, working, on]);
}

type Step = 'closed' | 'loading' | 'ask' | 'third' | 'sending';

const NONE: { result: ChatResult | null; loaded: boolean } = { result: null, loaded: false };
/** The last result read of each chat, so a chat opened again has its verdict in the first frame. Bounded; the newest stay. */
const KEPT_MAX = 40;
const kept = new WeakMap<Connection, Map<string, ChatResult | null>>();
function keep(conn: Connection, id: string, r: ChatResult | null): void {
  const all = kept.get(conn) ?? new Map<string, ChatResult | null>();
  kept.set(conn, all);
  all.delete(id);
  all.set(id, r);
  if (all.size > KEPT_MAX) all.delete(all.keys().next().value!);
}

/** The last finished answer with its detail (checks, files, not done, its question), read when the chat opens quiet and each time a turn ends. */
export function useChatResult(conn: Connection, id: string, working: boolean): { result: ChatResult | null; loaded: boolean } {
  const online = useApp((x) => x.conn === 'online');
  const [got, setGot] = useState(() => { const all = kept.get(conn); return all?.has(id) ? { result: all.get(id) ?? null, loaded: true } : NONE; });
  useEffect(() => {
    if (!online || working) return undefined;
    let live = true;
    void conn.call('session.result', { id, detail: true }).then((r) => { keep(conn, id, r ?? null); if (live) setGot({ result: r ?? null, loaded: true }); }, () => { if (live) setGot((cur) => ({ ...cur, loaded: true })); });
    return () => { live = false; };
  }, [conn, id, online, working]);
  return got;
}

/**
 * "Send failure to agent": a sheet with Not now left of the send and the text the agent gets behind a fold. From the 3rd send for one pull
 * request the Mac refuses until asked ("The agent has tried 3 times on this PR. Send again?", Medium risk) and the sheet asks again.
 */
export function SendFailure({ id, conn, disabled, wide }: { id: string; conn: Connection; disabled: boolean; /** The button takes the whole row. */ wide?: boolean }) {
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
  const kind = useApp((x) => x.sessions[id]?.kind);
  const agent = kind ? (AGENT_CHOICE_LABEL as Partial<Record<string, string>>)[kind] : undefined;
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
  const sentAt = usePrs((x) => x.fixSentAt[id]);
  const fixing = sentAt !== undefined && Date.now() - sentAt < SHIP_UI.fixTickMs;
  return (
    <>
      {fixing ? <T style={[TYPE.meta, { color: c['ink-3'] }]} testID="fix-sent">{C.fixSent('now')}</T> : null}
      <Button label={C.card.sendFailingChecks(agent)} disabled={disabled || quick} onPress={() => void sendNow()} testID="send-failure" style={wide ? st.sendWide : st.send} />
      <Sheet visible={step !== 'closed'} onClose={close} title={step === 'third' && third !== null ? C.thirdSend(third) : C.card.sendFailingAsk} testID="send-failure-sheet">
        {step === 'third' ? <T style={[TYPE.subhead, SEMIBOLD, { color: c['attn-text'] }]} testID="risk-word">{ask.word}</T> : null}
        <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{PHONE_CHAT.copy.sendWords(agent)}</T>
        {step === 'loading' ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{SHIP_UI.loading}</T> : null}
        {report ? (
          <View>
            <Press state={{ expanded: !folded }} label={C.whatAgentGets} onPress={() => setFolded((f) => !f)} testID="failure-report-toggle" hitSlop={0} style={[st.door, { backgroundColor: c.fill }]}>
              <T style={[TYPE.secondary, s.grow, { color: c.foreground }]}>{C.whatAgentGets}</T>
              <Chevron color={c['ink-3']} dir={folded ? 'right' : 'down'} size={SPACE.lg} />
            </Press>
            {folded ? null : <View style={[st.report, { backgroundColor: c.well, borderColor: c['well-border'] }]}><T style={[TYPE.code, { color: c['well-foreground'] }]} testID="failure-report" selectable>{report}</T></View>}
          </View>
        ) : null}
        {error ? <RpcNote raw={error} testID="send-failure-error" /> : null}
        <View style={st.answers} testID="send-failure-actions">
          <Button label={C.notNow} testID="send-failure-cancel" onPress={close} style={st.answer} />
          <Button label={C.card.sendFailingGo} testID="send-failure-go" variant="primary" disabled={step === 'loading' || step === 'sending' || report === null} onPress={() => void send(step === 'third')} style={st.answer} />
        </View>
      </Sheet>
    </>
  );
}

const st = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, minHeight: SPACE.xxl - SPACE.xs, paddingHorizontal: SPACE.md, borderRadius: RADIUS.pill, maxWidth: '100%' },
  send: { alignSelf: 'flex-start', marginBottom: SPACE.sm },
  sendWide: { alignSelf: 'stretch' },
  door: { minHeight: PHONE_GRID.buttonTall, borderRadius: RADIUS.control, flexDirection: 'row', alignItems: 'center', gap: PHONE_GRID.gap, paddingHorizontal: SPACE.md },
  answers: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.md },
  answer: { flexGrow: 1, flexBasis: 0, minHeight: PHONE_GRID.buttonTall },
  report: { borderWidth: HAIRLINE, borderRadius: RADIUS.code, padding: SPACE.md },
});
