import { OPEN_MODE, RECAP, resolveRecapMinutes, SUGGEST, TERMINAL, TERMINAL_COPY_ON_SELECT, MODEL_MENU } from '#config';
import { usePrefs } from '../../theme/prefs';
import { Switch, Tabs } from '../../ui';
import { BrowserSettings, PrefRow } from '../BrowserSettings';
import { EndOfTurnSettings } from '../EndOfTurnSettings';
import { FileOpenSettings, LinkSettings } from '../LinkSettings';
import { Row } from '../parts';
import { SmartTitleSettings } from '../SmartTitleSettings';
import { TuningSettings } from '../TuningSettings';
import { AdvancedFold, Section, Sections } from '../row';
import { advancedCount } from './count';
import { AgentProgressLines, AutoContinueRows, DefaultEditor, KeepAwakeRow, NewChatCli } from './legacyRows';

/**
 * General (ticket 1165, L0): what the old General and Chats pages held that is about how the app behaves day to day, in the sections of the new tree, with
 * today's rows. Lane L1 converts each to `S/row/*`. New chats · Chats · Links and files · This Mac · After a restart, then the Advanced fold.
 */
export function General() {
  const prefs = usePrefs();
  const { min, max } = RECAP.limits;
  return (
    <Sections>
      <Section name="New chats">
        <NewChatCli />
        {/* ticket 115: a project can override this from its chat menu; ⌥⌘T always opens a terminal. */}
        <Row label={OPEN_MODE.copy.section} description={OPEN_MODE.copy.settingsHint}>
          <Tabs label={OPEN_MODE.copy.section} value={prefs.chatSurface} onValueChange={(v) => prefs.update({ chatSurface: v, chatSurfaceChosen: true })}
            items={OPEN_MODE.ids.map((id) => ({ value: id, label: OPEN_MODE.labels[id] }))} />
        </Row>
      </Section>
      <Section name="Chats">
        <SmartTitleSettings />
        <Row label={RECAP.copy.settingLabel} description={RECAP.copy.settingHelp}>
          <Switch aria-label={RECAP.copy.settingLabel} data-setting="recap" checked={prefs.recapOn} onChange={(e) => prefs.update({ recapOn: e.target.checked })} />
        </Row>
        {prefs.recapOn ? (
          <PrefRow label={RECAP.copy.minutesLabel} help={RECAP.copy.minutesHelp} value={prefs.recapMinutes === null ? null : String(prefs.recapMinutes)} placeholder={String(RECAP.idleMinutes)}
            invalid={RECAP.copy.invalid(min, max)} resetLabel={RECAP.copy.reset}
            check={(v) => /^\d+$/.test(v.trim()) && resolveRecapMinutes(Number(v)) === Number(v)}
            onCommit={(v) => prefs.update({ recapMinutes: v === '' || Number(v) === RECAP.idleMinutes ? null : Number(v) })} onReset={() => prefs.update({ recapMinutes: null })} />
        ) : null}
        <Row label={SUGGEST.copy.settingLabel} description={SUGGEST.copy.settingHelp}>
          <Switch aria-label={SUGGEST.copy.settingLabel} data-setting="new-chat-suggest" checked={prefs.newChatSuggest} onChange={(e) => prefs.update({ newChatSuggest: e.target.checked })} />
        </Row>
      </Section>
      <Section name="Links and files">
        <LinkSettings />
        <FileOpenSettings />
        <DefaultEditor />
      </Section>
      <Section name="This Mac">
        <KeepAwakeRow />
      </Section>
      <Section name="After a restart">
        <Row label="Claude terminals after a restart" description="Resume each chat when its terminal is first shown, or offer Resume.">
          <Tabs label="Claude terminals after a restart" value={prefs.autoResumeClaude ? 'resume' : 'ask'} onValueChange={(v) => prefs.update({ autoResumeClaude: v === 'resume' })}
            items={[{ value: 'resume', label: 'Resume' }, { value: 'ask', label: 'Ask' }]} />
        </Row>
        <AutoContinueRows />
      </Section>
      <AdvancedFold count={advancedCount('general')}>
        <Section name="Terminals">
          <Row label={TERMINAL.scrollbackCopy.label} description={TERMINAL.scrollbackCopy.description}>
            <Tabs label={TERMINAL.scrollbackCopy.label} value={String(prefs.terminalScrollback)} onValueChange={(v) => prefs.update({ terminalScrollback: Number(v) })}
              items={TERMINAL.scrollbackChoices.map((n) => ({ value: String(n), label: n.toLocaleString('en-US') }))} />
          </Row>
          <Row label={TERMINAL_COPY_ON_SELECT.label} description={TERMINAL_COPY_ON_SELECT.description}>
            <Switch aria-label={TERMINAL_COPY_ON_SELECT.label} checked={prefs.terminalCopyOnSelect} onChange={(e) => prefs.update({ terminalCopyOnSelect: e.target.checked })} />
          </Row>
          <Row label={MODEL_MENU.setting.label} description={MODEL_MENU.setting.description}>
            <Switch aria-label={MODEL_MENU.setting.label} checked={prefs.latestModelsFirst} onChange={(e) => prefs.update({ latestModelsFirst: e.target.checked })} />
          </Row>
        </Section>
        <Section name="Browser"><BrowserSettings /></Section>
        <Section name="Turn summary"><EndOfTurnSettings /></Section>
        <Section name="Fine tuning"><TuningSettings /></Section>
        <Section name="Sub-agent progress lines"><AgentProgressLines /></Section>
      </AdvancedFold>
    </Sections>
  );
}
