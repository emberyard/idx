import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { phoneShip, usageResetIn, usageResetLine, usageView } from '@idx/phone-core';
import { AGENT_CHOICE_LABEL, bypassConfirmedFor, DANGER_DIALOGS, PERMISSION_MODES, PHONE_CHAT_V2, PHONE_REMOTE, permissionModeDescription, type PermissionModeId } from '@idx/protocol/config';
import type { Session } from '@idx/protocol/schemas';
import type { BypassFacts } from '@idx/protocol/config';
import { useApp } from '../store';
import { usePr } from '../ship';
import { Button, Chevron, Grouped, Meter, Row, Section, T, TextButton } from '../kit';
import { ModeBars } from '../ModeMark';
import { MEDIUM, SPACE, TYPE, useTheme } from '../theme';
import { Sheet } from './Sheet';
import { prLine } from './ShipCard';

const C = PHONE_CHAT_V2.copy;
export type DetailsPage = 'root' | 'model' | 'mode';

/**
 * The chat details sheet (spec 3.5): the agent, the model and mode (each opens a picker of selectable rows with a check), this account's
 * limits when the Mac reported them, the changes of the last turn and the pull request. The model and mode behaviour and the Bypass
 * confirmation are unchanged: the Mac still decides, the sheet only asks. Opened from the header's info button (root) and from the
 * message box chips (straight to that picker).
 */
export function SettingsSheet({ visible, onClose, session, safety, onMode, onModel, error, modelName, models = [], page: start = 'root', changes }: {
  visible: boolean; onClose: () => void; session: Session | undefined; safety: BypassFacts;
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
  const usage = useApp((x) => x.usage);
  const { pr, checks } = usePr(session?.id ?? null);
  useEffect(() => { if (visible) { setPage(start); setConfirming(false); } }, [visible, start]);
  const current = session?.permissionMode ?? PHONE_REMOTE.defaultMode;
  const modes = PERMISSION_MODES.find((m) => m.id === current);
  const agent = session?.kind ? (AGENT_CHOICE_LABEL as Partial<Record<string, string>>)[session.kind] ?? session.kind : null;
  const account = useMemo(() => usageView(usage).find((a) => a.provider === session?.kind), [usage, session?.kind]);
  const ship = pr ? phoneShip(pr, checks) : null;
  const modelText = modelName ?? session?.model ?? C.modelUnknown;
  const choose = (mode: PermissionModeId) => {
    if (mode === 'bypass' && session && !bypassConfirmedFor(safety, session.projectId)) { setConfirming(true); return; }
    onMode(mode, false);
  };
  const close = () => { setConfirming(false); onClose(); };
  const title = confirming ? DANGER_DIALOGS.bypass.title(DANGER_DIALOGS.bypass.scope.thisProject) : page === 'model' ? C.model : page === 'mode' ? C.modeHeading : C.chatDetails;
  return (
    <Sheet visible={visible} onClose={close} testID="settings-sheet">
      <View style={st.bar}>
        {page !== 'root' && !confirming ? (
          <TextButton label={C.chatDetails} onPress={() => setPage('root')} testID="settings-back" />
        ) : <View />}
        <T style={[TYPE.navTitle, st.title, { color: c['foreground-strong'] }]} accessibilityRole="header" numberOfLines={1} ellipsizeMode="middle">{title}</T>
        <TextButton label={C.close} onPress={close} testID="settings-done" align="flex-end" />
      </View>
      {confirming ? (
        <View style={st.gap} testID="bypass-confirm">
          <T style={[TYPE.reading, { color: c.foreground }]}>{DANGER_DIALOGS.bypass.body}</T>
          <View style={st.buttons}>
            <Button size="big" label={DANGER_DIALOGS.cancel} onPress={() => setConfirming(false)} testID="bypass-cancel" style={st.flex} />
            <Button size="big" variant="primary" label={DANGER_DIALOGS.bypass.confirm} onPress={() => { setConfirming(false); onMode('bypass', true); }} testID="bypass-ok" style={st.flex} />
          </View>
        </View>
      ) : page === 'model' ? (
        <Picker footer={error}>
          <Grouped testID="sheet-model">
            {onModel && models.length > 0 ? models.map((m, i) => (
              <Row key={m.id} first={i === 0} variant="selectable" selected={m.label === modelName || m.id === session?.model} title={m.label} testID={`sheet-model-${m.id}`}
                onPress={() => onModel(m.id)} />
            )) : <Row first variant="setting" title={modelText} testID="sheet-model-current" />}
          </Grouped>
        </Picker>
      ) : page === 'mode' ? (
        <Picker footer={error} note={current === 'bypass' ? permissionModeDescription('bypass', 'claude', safety.bypassHeld) : C.bypassNote}>
          <Grouped testID="sheet-mode">
            {PERMISSION_MODES.filter((m) => (PHONE_REMOTE.modes as readonly string[]).includes(m.id)).map((m, i) => (
              <Row key={m.id} first={i === 0} variant="selectable" selected={m.id === current} testID={`mode-${m.id}`} onPress={() => choose(m.id)} accessibilityLabel={m.label}>
                <View style={st.modeLine}>
                  <T style={[TYPE.rowTitle, { color: c['foreground-strong'] }]}>{m.label}</T>
                  <ModeBars mode={m.id} color={c['ink-2']} />
                </View>
              </Row>
            ))}
          </Grouped>
        </Picker>
      ) : (
        <View style={st.root}>
          <Section grouped first title={C.agentRow}>
            <Row first variant="setting" testID="sheet-agent" title={agent ?? C.modelUnknown} kind={session?.kind} detail={account?.label} detailLines={1} />
          </Section>
          <Section grouped>
            <Row first variant="nav" testID="sheet-model" onPress={() => setPage('model')} accessory={<Value text={modelText} />}>
              <T style={[TYPE.rowTitle, st.grow, { color: c['foreground-strong'] }]}>{C.model}</T>
            </Row>
            <Row variant="nav" testID="sheet-mode" onPress={() => setPage('mode')} accessory={<Value text={modes?.label ?? current} />}>
              <T style={[TYPE.rowTitle, st.grow, { color: c['foreground-strong'] }]}>{C.modeHeading}</T>
            </Row>
          </Section>
          {account && account.windows.length > 0 ? (
            <Section grouped title={C.limitsRow} testID="sheet-limits">
              {account.windows.slice(0, 2).map((w, i) => {
                const reset = usageResetIn(w.resetsAt) ?? usageResetLine(w.resetsAt);
                return (
                  <Row key={w.id} first={i === 0} variant="setting" testID={`sheet-limit-${w.id}`}>
                    <View style={st.limit}>
                      <T style={[TYPE.rowTitle, st.grow, { color: c['foreground-strong'] }]}>{w.label}</T>
                      <T style={[TYPE.secondary, TYPE.num, MEDIUM, { color: c['ink-2'] }]}>{w.percent === null ? '' : `${w.percent}%`}</T>
                    </View>
                    {w.percent !== null ? <Meter percent={w.percent} label={w.label} /> : null}
                    {reset ? <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]}>{reset}</T> : null}
                  </Row>
                );
              })}
            </Section>
          ) : null}
          {changes || ship ? (
            <Section grouped>
              {changes ? (
                <Row first variant="nav" testID="sheet-changes" onPress={() => { close(); changes.onPress(); }} accessory={<Value text={changes.text} />}>
                  <T style={[TYPE.rowTitle, st.grow, { color: c['foreground-strong'] }]}>{C.changesRow}</T>
                </Row>
              ) : null}
              {ship ? (
                <Row first={!changes} variant="nav" testID="sheet-pr" disabled={!ship.url} onPress={() => { if (ship.url) void Linking.openURL(ship.url); }} accessory={<Value text={prLine(ship)} />}
                  accessibilityLabel={`${C.pullRequestRow}: #${ship.number}: ${ship.hover}`}>
                  <T style={[TYPE.rowTitle, st.grow, { color: c['foreground-strong'] }]}>{C.pullRequestRow}</T>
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
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: SPACE.sm, marginHorizontal: -SPACE.sm },
  title: { flex: 1, textAlign: 'center' },
  gap: { gap: SPACE.md },
  buttons: { flexDirection: 'row', gap: SPACE.md },
  flex: { flex: 1 },
  grow: { flex: 1 },
  root: { gap: SPACE.sm, marginHorizontal: -SPACE.lg },
  err: { marginHorizontal: SPACE.lg + SPACE.lg },
  value: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, maxWidth: '55%' },
  valueText: { flexShrink: 1 },
  modeLine: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  limit: { flexDirection: 'row', alignItems: 'center' },
});
