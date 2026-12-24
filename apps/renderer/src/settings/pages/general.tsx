import { AGENT_ACTIVITY, AGENT_CHOICE_LABEL, LIMIT_CONTINUE, MODEL_MENU, NEW_CHAT_CLI, RESTART_RESUME, OPEN_MODE, SUGGEST, TERMINAL, TERMINAL_COPY_ON_SELECT, type OpenModeId } from '#config';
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
import { TrustLevelRow } from '../TrustSettings';
import { numberAsText } from './models';
import { type Choice, AdvancedFold, BETA_SECTION, Section, Sections, SegmentedRow, SelectRow, SwitchRow, useHomeValue } from '../row';

/**
 * Chats (ticket 1928): what a new chat starts with, what carries on by itself, and how links and files open. The rest sits behind the page's one
 * "More settings" row. The per-project restart choice lives in the project's menu (Projects), not here.
 */
const CLIS: readonly Choice<(typeof NEW_CHAT_CLI.ids)[number]>[] = NEW_CHAT_CLI.ids.map((id) => ({ value: id, label: id === 'last' ? NEW_CHAT_CLI.lastLabel : AGENT_CHOICE_LABEL[id] }));
function NewChatCliRow() {
  return <SelectRow k="newChatCli" options={CLIS} more={NEW_CHAT_CLI.hint} />;
}
const SURFACES: readonly Choice<OpenModeId>[] = OPEN_MODE.ids.map((id) => ({ value: id, label: OPEN_MODE.labels[id] }));
const RESUME = { read: (raw: unknown): 'resume' | 'ask' => (raw === false ? 'ask' : 'resume'), write: (v: 'resume' | 'ask') => v === 'resume', default: 'resume' as const };
const RESUME_CHOICES: readonly Choice<'resume' | 'ask'>[] = [{ value: 'resume', label: 'Resume' }, { value: 'ask', label: 'Ask' }];
const LIMIT_MODE = { read: (raw: unknown): 'ask' | 'auto' => (raw === 'ask' || raw === 'auto' ? raw : LIMIT_CONTINUE.defaultMode), write: (v: 'ask' | 'auto') => v, default: LIMIT_CONTINUE.defaultMode };
const LIMIT_CHOICES: readonly Choice<'ask' | 'auto'>[] = [{ value: 'ask', label: LIMIT_CONTINUE.ask }, { value: 'auto', label: LIMIT_CONTINUE.auto }];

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
    <Row label={CALM_SCREEN.wayBack.title}>
      <Button size="sm" variant="secondary" data-calm-way-back onClick={() => void backToOldScreen()}>{CALM_SCREEN.wayBack.button}</Button>
    </Row>
  );
}

export function General() {
  return (
    <Sections>
      <Section name="New chats">
        <WayBackRow />
        <NewChatCliRow />
        <SelectRow<OpenModeId> k="chatSurface" options={SURFACES} more={OPEN_MODE.copy.settingsHint} />
        <TrustLevelRow />
      </Section>
      <Section name="Carry on by itself">
        <SwitchRow k="autoContinueInterrupted" more={RESTART_RESUME.setting.description} />
        <SwitchRow k="retryPassingErrors" />
        <SegmentedRow<'ask' | 'auto'> k="limitContinueMode" enc={LIMIT_MODE} options={LIMIT_CHOICES} more={LIMIT_CONTINUE.terms} />
      </Section>
      <Section name="Chats">
        <SmartTitleRow />
        <LinkModeRow />
        <FileOpenRow />
      </Section>
      <AdvancedFold sections={[DICTATION.copy.settings.name]}>
        <Section name="Chats"><SmartTitleModelRow /><SwitchRow k="newChatSuggest" more={SUGGEST.copy.settingHelp} /><SegmentedRow<'resume' | 'ask'> k="autoResumeClaude" enc={RESUME} options={RESUME_CHOICES} /></Section>
        <Section name="Links and files"><LinkSitesRow /><FilePinRow /><EditorRow /></Section>
        <Section name="Terminals"><Terminals /></Section>
        <Section name="Helper progress lines"><SwitchRow k="agentProgressSummaries" more={AGENT_ACTIVITY.progressSummaries.description} /></Section>
        <VoiceNotesCard name={DICTATION.copy.settings.name} title={DICTATION.copy.settings.title} intro={DICTATION.copy.settings.intro} />
        <PlacedLabs home="general" name={BETA_SECTION} />
      </AdvancedFold>
    </Sections>
  );
}
