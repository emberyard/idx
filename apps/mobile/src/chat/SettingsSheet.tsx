import { limitAgeText, limitFigureText, limitHoverText, type LimitWindowView } from '@idx/protocol/limit-view';
import { LIMIT_VIEW } from '@idx/protocol/config-limits';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { bypassAskNeeded, chatLimitView, chatLimitWindows, phoneShip, rememberBypass } from '@idx/phone-core';
import { AGENT_CHOICE_LABEL, DANGER_DIALOGS, PERMISSION_MODES, PHONE_CHAT_V2, PHONE_REMOTE, type PermissionModeId } from '@idx/protocol/config';
import type { Session } from '@idx/protocol/schemas';
import type { BypassFacts } from '@idx/protocol/config';
import { useApp } from '../store';
import { usePr } from '../ship';
import { Button, Chevron, GlassButton, Grouped, Icon, MenuRow, Press, Row, Section, T, type IconName, type MenuItem } from '../kit';
import { HAIRLINE, HIT, MEDIUM, SPACE, TYPE, useTheme } from '../theme';
import { Sheet } from './Sheet';
import { BrandMark, isBrandIcon } from '../BrandMark';
import { modeChoices, type ModeChoice } from './modes';
import { BypassConfirmBody } from './BypassConfirm';
import { prLine } from './ShipCard';
import { compactModelName } from '@idx/protocol/model-search';

const C = PHONE_CHAT_V2.copy;
export type DetailsPage = 'root' | 'model' | 'mode';

/**
 * The chat details sheet (spec 3.5): the agent, the model and mode (each opens a picker of selectable rows with a check), this account's
 * limits when the Mac reported them, the changes of the last turn and the pull request. The model and mode behaviour and the Bypass
 * confirmation are unchanged: the Mac still decides, the sheet only asks. Opened from the header's info button (root) and from the
 * message box chips (straight to that picker).
 */
export function SettingsSheet({ visible, onClose, refreshing = false, session, safety, onMode, onModel, error, modelName, models = [], page: start = 'root', changes }: {
  visible: boolean; onClose: () => void;
  /** A fresh reading of this chat's account is being read: each figure says how old it is meanwhile (never a spinner in its place). */
  refreshing?: boolean;
  session: Session | undefined; safety: BypassFacts;
  onMode: (mode: PermissionModeId, confirmBypass: boolean) => void;
  /** Present when the Mac lists models (`session.setModel`). Absent = the name is plain text. */
  onModel?: (model: string) => void;
  error: string | null;
  modelName?: string;
  models?: ReadonlyArray<{ id: string; label: string }>;
  /** Which page the sheet opens on. */
  page?: DetailsPage;
  /** The last turn's changes: "2 files · +10 −3", and what opens them. Absent = no row. */
  changes?: { text: string; onPress: () => void } | undefined;
}) {
  const { c } = useTheme();
  const [page, setPage] = useState<DetailsPage>(start);
  const [confirming, setConfirming] = useState(false);
  const accountUsage = useApp((x) => x.accountUsage);
  const profiles = useApp((x) => x.profiles);
  const { pr, checks } = usePr(session?.id ?? null);
  useEffect(() => { if (visible) { setPage(start); setConfirming(false); } }, [visible, start]);
  const current = session?.permissionMode ?? PHONE_REMOTE.defaultMode;
  const modes = PERMISSION_MODES.find((m) => m.id === current);
  const agent = session?.kind ? (AGENT_CHOICE_LABEL as Partial<Record<string, string>>)[session.kind] ?? session.kind : null;
  // IDX-1529: THIS chat's account (by its id, never the first account of its CLI) and its model, through the desktop's one limit view.
  const accountLabel = profiles.find((p) => p.id === session?.profileId)?.label ?? null;
  const limits = useMemo(() => chatLimitWindows(chatLimitView(session, accountUsage, Date.now()), 2), [session, accountUsage]);
  const ship = pr ? phoneShip(pr, checks) : null;
  // IDX-1370: a long local name shows its short form with its tag kept (the value cell is one line); the picker rows carry the whole id.
  const modelText = compactModelName(modelName ?? session?.model ?? C.modelUnknown, 28);
  // Not memoised: the Mac's rule for Run without asking is read every time the list is drawn.
  const choices = modeChoices(session?.kind, safety.bypassHeld);
  const choose = (mode: PermissionModeId) => {
    // IDX-1343: Run without asking asks once per project, as on the Mac (none where the Mac or this phone already confirmed it). Every Bypass call carries the flag.
    if (mode === 'bypass' && bypassAskNeeded(safety, session?.projectId)) { setConfirming(true); return; }
    onMode(mode, mode === 'bypass');
  };
  const close = () => { setConfirming(false); onClose(); };
  const title = confirming ? DANGER_DIALOGS.bypass.title(DANGER_DIALOGS.bypass.scope.thisProject) : page === 'model' ? C.model : page === 'mode' ? C.modeHeading : C.chatDetails;
  return (
    <Sheet visible={visible} onClose={close} detent="large" label={C.chatDetails} testID="settings-sheet">
      <View style={st.bar}>
        {/* IDX-1113 look pass: a round glass ✕ (or the back chevron on a picker) at the left, the title centred; nothing at the right. */}
        <View style={st.side}>
          {page !== 'root' && !confirming ? (
            <GlassButton label={C.chatDetails} onPress={() => setPage('root')} testID="settings-back"><Chevron color={c['foreground-strong']} dir="left" size={SPACE.lg + SPACE.xs} /></GlassButton>
          ) : <GlassButton name="close" label={C.close} onPress={close} testID="settings-done" />}
        </View>
        <T style={[TYPE.navTitle, st.title, { color: c['foreground-strong'] }]} accessibilityRole="header" numberOfLines={1}>{title}</T>
        <View style={st.side} />
      </View>
      {confirming ? (
        <BypassConfirmBody onCancel={() => setConfirming(false)} onConfirmed={() => { setConfirming(false); rememberBypass(session?.projectId); onMode('bypass', true); }} />
      ) : page === 'model' ? (
        <Picker footer={error}>
          <Grouped testID="sheet-model">
            {onModel && models.length > 0 ? models.map((m, i) => {
              const short = compactModelName(m.label, 64); const item: MenuItem = { id: m.id, title: short, ...(/[:/]/.test(m.id) && short !== m.id ? { detail: m.id } : {}), selected: m.label === modelName || m.id === session?.model, onPress: () => onModel(m.id), testID: `sheet-model-${m.id}` };
              return <MenuRow key={m.id} item={item} first={i === 0} onPick={() => item.onPress()} />;
            }) : <Row first variant="setting" title={modelText} testID="sheet-model-current" />}
          </Grouped>
        </Picker>
      ) : page === 'mode' ? (
        <Picker footer={error} note={C.bypassNote}>
          <Grouped testID="sheet-mode">
            {choices.map((m, i) => {
              // The desktop's words for the mode and its meaning for THIS agent; a mode that cannot be picked is dimmed and says why in place of the meaning.
              const item: MenuItem = { id: m.id, title: m.label, detail: m.reason ?? m.description, selected: m.id === current, disabled: !m.available && m.id !== current, onPress: () => choose(m.id), testID: `mode-${m.id}` };
              return <MenuRow key={m.id} item={item} first={i === 0} onPick={() => item.onPress()} />;
            })}
          </Grouped>
        </Picker>
      ) : (
        <View style={st.root}>
          <Section grouped first title={C.modeHeading} testID="sheet-mode">
            {choices.map((m, i) => <ModeRow key={m.id} m={m} first={i === 0} selected={m.id === current} onPick={() => choose(m.id)} />)}
          </Section>
          <T style={[TYPE.meta, st.err, { color: c['ink-3'] }]}>{C.bypassNote}</T>
          <Section grouped title={C.agentRow}>
            <Row first variant="setting" testID="sheet-agent">
              {/* The agent's real mark beside its name, on one left edge with the rows below. */}
              <View style={st.agentLine}>
                {session?.kind && isBrandIcon(session.kind) ? <BrandMark id={session.kind} size={20} /> : null}
                <T style={[TYPE.rowTitle, st.agentName, { color: c['foreground-strong'] }]} numberOfLines={1}>{agent ?? C.modelUnknown}</T>
              </View>
              {accountLabel ? <T style={[TYPE.secondary, { color: c['ink-2'] }]} numberOfLines={1} testID="sheet-account">{accountLabel}</T> : null}
            </Row>
            <Row variant="nav" testID="sheet-model" onPress={() => setPage('model')} accessory={<Value text={modelText} />}>
              <T style={[TYPE.rowTitle, { color: c['foreground-strong'] }]}>{C.model}</T>
            </Row>
          </Section>
          {limits.length > 0 ? (
            <Section grouped title={C.limitsRow} testID="sheet-limits">
              {limits.map((w, i) => <LimitRow key={w.id} w={w} kind={session?.kind} first={i === 0} refreshing={refreshing} />)}
            </Section>
          ) : null}
          {changes || ship ? (
            <Section grouped>
              {changes ? (
                <Row first variant="nav" testID="sheet-changes" onPress={() => { close(); changes.onPress(); }} accessory={<Value text={changes.text} />}>
                  <T style={[TYPE.rowTitle, { color: c['foreground-strong'] }]}>{C.changesRow}</T>
                </Row>
              ) : null}
              {ship ? (
                <Row first={!changes} variant="nav" testID="sheet-pr" disabled={!ship.url} onPress={() => { if (ship.url) void Linking.openURL(ship.url); }} accessory={<Value text={prLine(ship)} />}
                  accessibilityLabel={`${C.pullRequestRow}: #${ship.number}: ${ship.hover}`}>
                  <T style={[TYPE.rowTitle, { color: c['foreground-strong'] }]}>{C.pullRequestRow}</T>
                </Row>
              ) : null}
            </Section>
          ) : null}
          {error ? <T style={[TYPE.meta, st.err, { color: c['danger-text'] }]} accessibilityRole="alert" testID="settings-error">{error}</T> : null}
        </View>
      )}
    </Sheet>
  );
}

const MODE_ICON: Readonly<Record<string, IconName>> = { ask: 'shield', 'accept-edits': 'copy', plan: 'plan', bypass: 'warn' };

/** One mode: its symbol, the name (amber for Run without asking), one line of meaning (or why it is not available), a check on the chosen one. Hairlines only between rows. */
function ModeRow({ m, first, selected, onPick }: { m: ModeChoice; first: boolean; selected: boolean; onPick: () => void }) {
  const { c } = useTheme();
  const warn = m.dangerous;
  return (
    <Press onPress={onPick} testID={`mode-${m.id}`} label={`${m.label}, ${m.reason ?? m.description}`} state={{ selected }} disabled={!m.available && !selected} hitSlop={0} style={st.mode}>
      {!first ? <View style={[st.modeLine, { backgroundColor: c.hairline }]} /> : null}
      <Icon name={MODE_ICON[m.id] ?? 'mode'} color={warn ? c['attn-text'] : c['ink-2']} size={SPACE.lg + SPACE.xs} />
      <View style={st.grow}>
        <T style={[TYPE.rowTitle, MEDIUM, { color: warn ? c['attn-text'] : c['foreground-strong'] }]} numberOfLines={1}>{m.label}</T>
        <T style={[TYPE.meta, { color: c['ink-3'] }]} numberOfLines={3}>{m.reason ?? m.description}</T>
      </View>
      {selected ? <Icon name="check" color={c['foreground-strong']} size={SPACE.lg} /> : <View style={st.checkSlot} />}
    </Press>
  );
}

/** A limit: the agent's mark and the window's name, "N% left" in mono, a 4 pt bar of what is left (amber under 30%) and when it resets. */
/** One window of this chat's limits: the desktop's figure ("19% left"), name, reset and, when the figure is old, its age. */
function LimitRow({ w, kind, first, refreshing }: { w: LimitWindowView; kind: string | undefined; first: boolean; refreshing: boolean }) {
  const { c } = useTheme();
  const left = w.left ?? null;
  const low = w.state === 'near' || w.state === 'reached';
  const label = w.name;
  const age = w.age ?? (refreshing && w.readAt !== undefined ? LIMIT_VIEW.copy.asOf(limitAgeText(Date.now() - w.readAt)) : null);
  const reset = [w.reset ? LIMIT_VIEW.copy.resets(w.reset) : null, age].filter(Boolean).join(' · ');
  return (
    <View style={st.limitRow} testID={`sheet-limit-${w.id}`} accessible accessibilityLabel={limitHoverText(w, Date.now()).replace(/\n/g, ', ')}>
      {!first ? <View style={[st.modeLine, { backgroundColor: c.hairline }]} /> : null}
      <View style={st.limit}>
        {kind && isBrandIcon(kind) ? <BrandMark id={kind} size={16} /> : null}
        <T style={[TYPE.rowTitle, st.grow, { color: c['foreground-strong'] }]} numberOfLines={1}>{label}</T>
        <T style={[TYPE.code, { color: low ? c['attn-text'] : c['ink-2'] }]} testID={`sheet-limit-figure-${w.id}`}>{limitFigureText(w, 'left')}</T>
      </View>
      {left !== null ? <View style={[st.track, { backgroundColor: c.fill }]} accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: left }}><View style={[st.trackFill, { width: `${left}%`, backgroundColor: low ? c.attn : c['ink-3'] }]} /></View> : null}
      {reset ? <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]} testID={`sheet-limit-reset-${w.id}`}>{reset}</T> : null}
    </View>
  );
}

/** The value at the right of a nav row, then its chevron. */
function Value({ text }: { text: string }) {
  const { c } = useTheme();
  return (
    <View style={st.value}>
      <T style={[TYPE.secondary, st.valueText, { color: c['ink-2'] }]} numberOfLines={1} ellipsizeMode="middle" cutOk>{text}</T>
      <Chevron color={c['ink-3']} dir="right" size={SPACE.md} />
    </View>
  );
}

function Picker({ children, note, footer }: { children: ReactNode; note?: string | undefined; footer: string | null }) {
  const { c } = useTheme();
  return (
    <View style={st.root}>
      {children}
      {note ? <T style={[TYPE.meta, st.err, { color: c['ink-3'] }]}>{note}</T> : null}
      {footer ? <T style={[TYPE.meta, st.err, { color: c['danger-text'] }]} accessibilityRole="alert" testID="settings-error">{footer}</T> : null}
    </View>
  );
}

const st = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: SPACE.sm, minHeight: HIT },
  title: { flex: 1, textAlign: 'center' },
  // IDX-1113: the sides grow to their content (a long word or large text), never a fixed width that cut "Done" and the back chevron at the sheet's edges.
  side: { minWidth: HIT + SPACE.md, flexShrink: 0, justifyContent: 'center' },
  sideEnd: { alignItems: 'flex-end' },
  back: { width: HIT, height: HIT, justifyContent: 'center', alignItems: 'flex-start' },
  gap: { gap: SPACE.md },
  buttons: { flexDirection: 'row', gap: SPACE.md },
  flex: { flex: 1 },
  grow: { flex: 1 },
  root: { gap: SPACE.sm, marginHorizontal: -SPACE.lg },
  err: { marginHorizontal: SPACE.lg + SPACE.lg },
  value: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, maxWidth: '55%' },
  valueText: { flexShrink: 1 },
  limit: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  agentLine: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  agentName: { flexShrink: 1 },
  mode: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: 60, paddingVertical: SPACE.sm, paddingHorizontal: SPACE.lg },
  modeLine: { position: 'absolute', top: 0, left: SPACE.lg, right: SPACE.lg, height: HAIRLINE },
  checkSlot: { width: SPACE.lg },
  limitRow: { paddingVertical: SPACE.md, paddingHorizontal: SPACE.lg, gap: SPACE.sm },
  track: { height: SPACE.xs, borderRadius: SPACE.xs / 2, overflow: 'hidden' },
  trackFill: { height: '100%' },
});
