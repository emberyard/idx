import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { bypassConfirmedFor, DANGER_DIALOGS, PERMISSION_MODES, PHONE_CHAT_V2, PHONE_REMOTE, type PermissionModeId } from '@idx/protocol/config';
import type { Session } from '@idx/protocol/schemas';
import type { BypassFacts } from '@idx/protocol/config';
import { Chip, Btn, T, s } from '../ui';
import { RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Sheet } from './Sheet';

const C = PHONE_CHAT_V2.copy;

/**
 * IDX-746 P6: the model and mode sheet with Stop / Continue. The model is shown as the Mac reports it (changing it stays on the Mac:
 * `session.setModel` is not a phone call). Mode uses the same call and the same Bypass confirmation as the web phone app; Auto and
 * Don't ask are not offered.
 */
export function SettingsSheet({ visible, onClose, session, safety, working, online = false, onMode, onStop, onContinue, error, modelName }: {
  visible: boolean; onClose: () => void; session: Session | undefined; safety: BypassFacts; working: boolean; online?: boolean;
  onMode: (mode: PermissionModeId, confirmBypass: boolean) => void; onStop: () => void; onContinue: () => void; error: string | null;
  /** The human name from the Mac's model list. Absent = the id the session stored. */
  modelName?: string;
}) {
  const { c } = useTheme();
  const [confirming, setConfirming] = useState(false);
  const current = session?.permissionMode ?? PHONE_REMOTE.defaultMode;
  const choose = (mode: PermissionModeId) => {
    if (!online) return;
    if (mode === 'bypass' && session && !bypassConfirmedFor(safety, session.projectId)) { setConfirming(true); return; }
    onMode(mode, false);
  };
  const close = () => { setConfirming(false); onClose(); };
  return (
    <Sheet visible={visible} onClose={close} testID="settings-sheet">
      <View style={st.bar}>
        <T style={[TYPE.headline, { color: c['foreground-strong'] }]} accessibilityRole="header">{C.settings}</T>
        <Btn kind="plain" label={C.close} onPress={close} testID="settings-done" />
      </View>
      {confirming ? (
        <View style={st.gap} testID="bypass-confirm">
          <T style={[TYPE.headline, { color: c['error-foreground'] }]}>{DANGER_DIALOGS.bypass.title(DANGER_DIALOGS.bypass.scope.thisProject)}</T>
          <T style={[TYPE.subhead, { color: c.foreground }]}>{DANGER_DIALOGS.bypass.body}</T>
          <View style={st.row}>
            <Btn big label={DANGER_DIALOGS.cancel} onPress={() => setConfirming(false)} testID="bypass-cancel" style={s.grow} />
            <Btn big kind="danger" label={DANGER_DIALOGS.bypass.confirm} disabled={!online} onPress={() => { setConfirming(false); onMode('bypass', true); }} testID="bypass-ok" style={s.grow} />
          </View>
        </View>
      ) : (
        <>
          <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} accessibilityLabel={C.model}>{C.model.toUpperCase()}</T>
          <View style={[st.model, { backgroundColor: c.card }]} testID="sheet-model">
            <T style={[TYPE.body, { color: c.foreground }]}>{modelName ?? session?.model ?? C.modelUnknown}</T>
          </View>
          <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{C.modelNote}</T>
          <T style={[TYPE.footnote, st.heading, { color: c['muted-foreground'] }]} accessibilityLabel={C.modeHeading}>{C.modeHeading.toUpperCase()}</T>
          <View style={st.chips}>
            {PERMISSION_MODES.filter((m) => (PHONE_REMOTE.modes as readonly string[]).includes(m.id)).map((m) => (
              <Chip key={m.id} label={m.label} on={m.id === current} disabled={!online} onPress={() => choose(m.id)} testID={`mode-${m.id}`} />
            ))}
          </View>
          <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{C.bypassNote}</T>
          {error ? <T style={[TYPE.footnote, { color: c['error-foreground'] }]} accessibilityRole="alert" testID="settings-error">{error}</T> : null}
          <View style={st.row}>
            <Btn big label={C.stop} kind="danger" disabled={!online || !working} onPress={onStop} testID="sheet-stop" style={s.grow} />
            <Btn big label={C.continue} disabled={!online || working} onPress={onContinue} testID="sheet-continue" style={s.grow} />
          </View>
        </>
      )}
    </Sheet>
  );
}

const st = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  gap: { gap: SPACE.md },
  row: { flexDirection: 'row', gap: SPACE.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm },
  model: { padding: SPACE.md, borderRadius: RADIUS.control },
  heading: { marginTop: SPACE.sm },
});
