import { AGENT_ACTIVITY, CHAT_PROCESSES, LIMIT_CONTINUE, RESTART_RESUME, KEEP_AWAKE, MODEL_MENU, OPEN_MODE, SUGGEST, TERMINAL, TERMINAL_COPY_ON_SELECT, UNITS, type KeepAwakeMode, type OpenModeId } from '#config';
import { DICTATION } from '@idx/protocol/config-voice';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { backToOldScreen, useCalmScreen, wayBackOpen } from '../../store/calmScreen';
import { usePrefs } from '../../theme/prefs';
import { Button } from '../../ui';
import { Row } from '../parts';
import { EditorRow, FileOpenRow, FilePinRow, LinkModeRow, LinkSitesRow } from '../LinkSettings';
import { SmartTitleModelRow, SmartTitleRow } from '../SmartTitleSettings';
import { VoiceNotesCard } from '../VoiceNotesCard';
import { PlacedLabs } from '../LabsSettings';
import { type Choice, AdvancedFold, BETA_SECTION, Section, Sections, SegmentedRow, SelectRow, SwitchRow, useHomeValue } from '../row';
import { advancedCount } from './count';
import { numberAsText } from './models';

/**
 * General (ticket 1165, L1): how the app behaves day to day. New chats · Chats · Links and files · This Mac · After a restart, then one closed Advanced fold:
 * Terminals · Browser · Turn summary · Fine tuning · Sub-agent progress lines. Every row is a row component with its home key; a value that differs from its
 * default shows a dot and a reset in the row's slot. The per-project restart choice lives in the project's menu (Projects), not here.
 */
const SURFACES: readonly Choice<OpenModeId>[] = OPEN_MODE.ids.map((id) => ({ value: id, label: OPEN_MODE.labels[id] }));
const AWAKE: readonly Choice<KeepAwakeMode>[] = KEEP_AWAKE.modes.map((m) => ({ value: m, label: KEEP_AWAKE.copy.modeLabels[m] }));
const RESUME = { read: (raw: unknown): 'resume' | 'ask' => (raw === false ? 'ask' : 'resume'), write: (v: 'resume' | 'ask') => v === 'resume', default: 'resume' as const };
const RESUME_CHOICES: readonly Choice<'resume' | 'ask'>[] = [{ value: 'resume', label: 'Resume' }, { value: 'ask', label: 'Ask' }];
const LIMIT_MODE = { read: (raw: unknown): 'ask' | 'auto' => (raw === 'ask' || raw === 'auto' ? raw : LIMIT_CONTINUE.defaultMode), write: (v: 'ask' | 'auto') => v, default: LIMIT_CONTINUE.defaultMode };
const LIMIT_CHOICES: readonly Choice<'ask' | 'auto'>[] = [{ value: 'ask', label: LIMIT_CONTINUE.ask }, { value: 'auto', label: LIMIT_CONTINUE.auto }];

const idleLabel = (m: number): string => (m === CHAT_PROCESSES.idleStopAutomatic ? 'Automatic' : m === 0 ? 'Never' : m < UNITS.minutesPerHour ? `${m} min` : `${m / UNITS.minutesPerHour} h`);

/** Stored -1 = Automatic (follows free memory), 0 = Never, else minutes. A stored value that is not in the list still shows. */
function IdleStopRow() {
  const stored = useHomeValue<number>('chatIdleStopMinutes').value;
  const all = [CHAT_PROCESSES.idleStopAutomatic, ...CHAT_PROCESSES.idleStopMinutesChoices];
  const ids = typeof stored === 'number' && !all.includes(stored) ? [...all, stored] : all;
  return <SelectRow k="chatIdleStopMinutes" enc={numberAsText(CHAT_PROCESSES.idleStopAutomatic)} options={ids.map((m) => ({ value: String(m), label: idleLabel(m) }))} />;
}

function Terminals() {
  const scroll = useHomeValue<number>('terminalScrollback').value;
  const all: number[] = [...TERMINAL.scrollbackChoices];
  const ids = typeof scroll === 'number' && !all.includes(scroll) ? [...all, scroll].sort((a, b) => a - b) : all;
  return (
    <>
      <SelectRow k="terminalScrollback" enc={numberAsText(TERMINAL.scrollbackLines)} options={ids.map((n) => ({ value: String(n), label: n.toLocaleString('en-US') }))} more={TERMINAL.scrollbackCopy.description} />
      <SwitchRow k="terminalCopyOnSelect" more={TERMINAL_COPY_ON_SELECT.description} />
      <SwitchRow k="latestModelsFirst" more={MODEL_MENU.setting.description} />
    </>
  );
}

/** ticket 1877: the way back to the old screen, at the top of Chats for CALM_SCREEN.wayBackDays after the calmer one was first seen. */
function WayBackRow() {
  const on = useCalmScreen();
  const seen = usePrefs((p) => p.calmSeenAt);
  if (!wayBackOpen(on, seen, Date.now())) return null;
  return (
    <Row label={CALM_SCREEN.wayBack.title} description={CALM_SCREEN.wayBack.body}>
      <Button size="sm" variant="secondary" data-calm-way-back onClick={() => void backToOldScreen()}>{CALM_SCREEN.wayBack.button}</Button>
    </Row>
  );
}

export function General() {
  return (
    <Sections>
      <Section name="Chats" heading={false}>
        <WayBackRow />
        <SelectRow<OpenModeId> k="chatSurface" options={SURFACES} more={OPEN_MODE.copy.settingsHint} />
        <SmartTitleRow />
        <SwitchRow k="autoContinueInterrupted" more={RESTART_RESUME.setting.description} />
        <SwitchRow k="retryPassingErrors" />
        <SegmentedRow<'ask' | 'auto'> k="limitContinueMode" enc={LIMIT_MODE} options={LIMIT_CHOICES} more={LIMIT_CONTINUE.terms} />
        <LinkModeRow />
        <FileOpenRow />
        <SelectRow<KeepAwakeMode> k="keepAwake" options={AWAKE} more={KEEP_AWAKE.copy.help} />
      </Section>
      <AdvancedFold count={advancedCount('general')}>
        <Section name="Chats"><SmartTitleModelRow /><SwitchRow k="newChatSuggest" more={SUGGEST.copy.settingHelp} /><IdleStopRow /></Section>
        <Section name="After a restart"><SegmentedRow<'resume' | 'ask'> k="autoResumeClaude" enc={RESUME} options={RESUME_CHOICES} /></Section>
        <Section name="Links and files"><LinkSitesRow /><FilePinRow /><EditorRow /></Section>
        <Section name="Terminals"><Terminals /></Section>
        <Section name="Sub-agent progress lines"><SwitchRow k="agentProgressSummaries" more={AGENT_ACTIVITY.progressSummaries.description} /></Section>
        <Section name={AGENT_ACTIVITY.claudeChrome.label}><SwitchRow k="claudeChrome" more={AGENT_ACTIVITY.claudeChrome.description} /></Section>
        <VoiceNotesCard name={DICTATION.copy.settings.name} title={DICTATION.copy.settings.title} intro={DICTATION.copy.settings.intro} />
        <PlacedLabs home="general" name={BETA_SECTION} />
      </AdvancedFold>
    </Sections>
  );
}
