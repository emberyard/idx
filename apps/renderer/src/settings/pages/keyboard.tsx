import { INTERRUPT, SHORTCUT_LEARNING, SHORTCUT_SCOPE_LABELS, SHORTCUTS, type ShortcutScope, shortcutInfo, type ShortcutId } from '#config';
import { muteShortcut, resetShortcutHints } from '../../keys/hints';
import { useLearn } from '../../keys/learnStore';
import { usePrefs } from '../../theme/prefs';
import { Button, Switch, Tabs } from '../../ui';
import { KeysRow, Section, Sections } from '../row';
import { Row } from '../parts';
import { VimComposerRow } from './legacyRows';

/** ticket 498: shortcuts the user asked not to be reminded about, each with a way back. */
function MutedHints() {
  const mutedMap = useLearn((l) => l.state.muted);
  const muted = Object.keys(mutedMap) as ShortcutId[];
  const C = SHORTCUT_LEARNING.copy;
  return (
    <Row label={C.mutedTitle} description={C.mutedDescription}>
      {muted.length === 0 ? <span data-testid="muted-none" className="type-meta text-muted-foreground">{C.mutedNone}</span> : (
        <ul data-testid="muted-hints" className="flex flex-col items-end gap-1">
          {muted.map((id) => (
            <li key={id} className="flex items-center gap-2 type-ui">
              <span>{shortcutInfo(id).label}</span>
              <Button size="xs" variant="outline" onClick={() => muteShortcut(id, false)}>{C.unmute}</Button>
            </li>
          ))}
        </ul>
      )}
    </Row>
  );
}

/**
 * Keyboard (ticket 1165, L0): Message box · Hints · Shortcuts. The shortcut list is read only (rebinding is not built, open point 2); every key comes from the one table in
 * config.ts. "Open the shortcuts guide" is gone: the guide opens with its key and from ⌘K. Lane L1 converts the rows and adds the list's filter.
 */
export function Keyboard() {
  const prefs = usePrefs();
  const scopes = Object.keys(SHORTCUT_SCOPE_LABELS) as ShortcutScope[];
  const C = SHORTCUT_LEARNING.copy;
  return (
    <Sections>
      <Section name="Message box">
        <Row label={INTERRUPT.setting.label} description={INTERRUPT.setting.description}>
          <Switch aria-label={INTERRUPT.setting.label} checked={prefs.stopWithSingleEsc} onChange={(e) => prefs.update({ stopWithSingleEsc: e.target.checked })} />
        </Row>
        <VimComposerRow />
      </Section>
      <Section name="Hints">
        <Row label={C.hintsLabel} description={C.hintsDescription}>
          <Switch aria-label={C.hintsLabel} checked={prefs.showShortcutHints} onChange={(e) => prefs.update({ showShortcutHints: e.target.checked })} />
        </Row>
        <Row label={C.modeLabel} description={C.modeDescription}>
          <Tabs label={C.modeLabel} value={prefs.shortcutHintMode} onValueChange={(v) => prefs.update({ shortcutHintMode: v as 'normal' | 'relentless' })}
            items={SHORTCUT_LEARNING.hints.modeIds.map((id) => ({ value: id, label: C.modeLabels[id] }))} />
          {prefs.shortcutHintMode !== SHORTCUT_LEARNING.hints.defaultMode ? <Button variant="outline" size="sm" onClick={() => prefs.update({ shortcutHintMode: SHORTCUT_LEARNING.hints.defaultMode })}>{C.modeReset}</Button> : null}
        </Row>
        <Row label={C.resetHints} description={C.resetHintsDescription}>
          <Button size="sm" variant="outline" onClick={resetShortcutHints}>{C.resetHints}</Button>
        </Row>
        <MutedHints />
      </Section>
      {scopes.map((scope) => (
        <Section key={scope} name={SHORTCUT_SCOPE_LABELS[scope]}>
          {SHORTCUTS.filter((s) => s.scope === scope).map((s) => <KeysRow key={s.id} label={s.label} keys={s.keys} />)}
        </Section>
      ))}
    </Sections>
  );
}
