import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { bypassConfirmedFor, DANGER_DIALOGS, PERMISSION_MODES, PHONE_CHAT_V2, PHONE_REMOTE, permissionModeDescription, type PermissionModeId } from '@idx/protocol/config';
import type { Session } from '@idx/protocol/schemas';
import type { BypassFacts } from '@idx/protocol/config';
import { s } from '../ui';
import { Chip, Button, T, TextButton } from '../kit';
import { SPACE, TYPE, useTheme } from '../theme';
import { Sheet } from './Sheet';

const C = PHONE_CHAT_V2.copy;

/**
 * IDX-746 P6: the model and mode sheet with Stop / Continue. The model is shown as the Mac reports it (changing it stays on the Mac:
 * `session.setModel` is not a phone call). Mode uses the same call and the same Bypass confirmation as the web phone app; Auto and
 * Don't ask are not offered.
 */
export function SettingsSheet({ visible, onClose, session, safety, onMode, onModel, error, modelName, models = [] }: {
  visible: boolean; onClose: () => void; session: Session | undefined; safety: BypassFacts;
  onMode: (mode: PermissionModeId, confirmBypass: boolean) => void;
  /** Present when the Mac lists models (`session.setModel`). Absent = the name is plain text. */
  onModel?: (model: string) => void;
  error: string | null;
  modelName?: string;
  models?: ReadonlyArray<{ id: string; label: string }>;
}) {
  const { c } = useTheme();
  const [confirming, setConfirming] = useState(false);
  const [about, setAbout] = useState(false);
  const current = session?.permissionMode ?? PHONE_REMOTE.defaultMode;
  const choose = (mode: PermissionModeId) => {
    if (mode === 'bypass' && session && !bypassConfirmedFor(safety, session.projectId)) { setConfirming(true); return; }
    onMode(mode, false);
  };
  const close = () => { setConfirming(false); onClose(); };
  return (
    <Sheet visible={visible} onClose={close} testID="settings-sheet">
      <View style={st.bar}>
        <T style={[TYPE.headline, { color: c['foreground-strong'] }]} accessibilityRole="header">{C.settings}</T>
        <Button variant="ghost" label={C.close} onPress={close} testID="settings-done" />
      </View>
      {confirming ? (
        <View style={st.gap} testID="bypass-confirm">
          <T style={[TYPE.headline, { color: c['danger-text'] }]}>{DANGER_DIALOGS.bypass.title(DANGER_DIALOGS.bypass.scope.thisProject)}</T>
          <T style={[TYPE.subhead, { color: c.foreground }]}>{DANGER_DIALOGS.bypass.body}</T>
          <View style={st.row}>
            <Button size="big" label={DANGER_DIALOGS.cancel} onPress={() => setConfirming(false)} testID="bypass-cancel" style={s.grow} />
            <Button size="big" variant="danger" label={DANGER_DIALOGS.bypass.confirm} onPress={() => { setConfirming(false); onMode('bypass', true); }} testID="bypass-ok" style={s.grow} />
          </View>
        </View>
      ) : (
        <>
          <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{C.model}</T>
          {onModel && models.length > 0 ? (
            <View style={st.chips} testID="sheet-model">
              {models.map((m) => (
                <Chip key={m.id} label={m.label} on={m.label === modelName || m.id === session?.model} onPress={() => onModel(m.id)} testID={`sheet-model-${m.id}`} />
              ))}
            </View>
          ) : (
            <T style={[TYPE.body, { color: c.foreground }]} testID="sheet-model">{modelName ?? session?.model ?? C.modelUnknown}</T>
          )}
          <T style={[TYPE.footnote, st.heading, { color: c['muted-foreground'] }]}>{C.modeHeading}</T>
          <View style={st.chips}>
            {PERMISSION_MODES.filter((m) => (PHONE_REMOTE.modes as readonly string[]).includes(m.id)).map((m) => (
              <Chip key={m.id} mode={m.id} label={m.label} on={m.id === current} onPress={() => choose(m.id)} testID={`mode-${m.id}`} />
            ))}
          </View>
          <TextButton inline expanded={about} label={C.modeHeading} onPress={() => setAbout((v) => !v)} testID="mode-about" />
          {about ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{current === 'bypass' ? permissionModeDescription('bypass', 'claude', safety.bypassHeld) : C.bypassNote}</T> : null}
          {error ? <T style={[TYPE.footnote, { color: c['danger-text'] }]} accessibilityRole="alert" testID="settings-error">{error}</T> : null}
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
  heading: { marginTop: SPACE.sm },
});
