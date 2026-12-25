import { AGENT_ACTIVITY, AGENT_CHOICE_LABEL, LIMIT_CONTINUE, MODEL_MENU, NEW_CHAT_CLI, RESTART_RESUME, OPEN_MODE, SETTINGS_NAV, SUGGEST, TERMINAL, TERMINAL_COPY_ON_SELECT, type OpenModeId } from '#config';
import { DICTATION } from '@idx/protocol/config-voice';
import { ChevronDown } from 'lucide-react';
import { usePrefs } from '../../theme/prefs';
import { Button, DropdownMenu, type MenuEntry } from '../../ui';
import { EditorRow, FileOpenRow, FilePinRow, LinkModeRow, LinkSitesRow } from '../LinkSettings';
import { SmartTitleModelRow, SmartTitleRow } from '../SmartTitleSettings';
import { VoiceNotesCard } from '../VoiceNotesCard';
import { PlacedLabs } from '../LabsSettings';
import { useTrustPick } from '../TrustSettings';
import { numberAsText } from './models';
import { type Choice, AdvancedFold, BETA_SECTION, Section, Sections, SegmentedRow, SelectRow, SettingRow, SwitchRow, useHomeValue } from '../row';

/**
 * Chats (ticket 1928): what a new chat starts with, what carries on by itself, and how links and files open. The rest sits behind the page's one
 * "More settings" row. The per-project restart choice lives in the project's menu (Projects), not here.
 */
const CLIS: readonly Choice<(typeof NEW_CHAT_CLI.ids)[number]>[] = NEW_CHAT_CLI.ids.map((id) => ({ value: id, label: id === 'last' ? NEW_CHAT_CLI.lastLabel : AGENT_CHOICE_LABEL[id] }));
const SURFACES: readonly Choice<OpenModeId>[] = OPEN_MODE.ids.map((id) => ({ value: id, label: OPEN_MODE.labels[id] }));
/** ticket 2036: what the block holds, said by its heading (deep links still name it "Chats"). */
const LINKS_TITLE = NEW_CHAT_CLI.rowCopy.linksTitle;
const RESUME = { read: (raw: unknown): 'resume' | 'ask' => (raw === false ? 'ask' : 'resume'), write: (v: 'resume' | 'ask') => v === 'resume', default: 'resume' as const };
const RESUME_CHOICES: readonly Choice<'resume' | 'ask'>[] = [{ value: 'resume', label: 'Resume' }, { value: 'ask', label: 'Ask' }];
const LIMIT_MODE = { read: (raw: unknown): 'ask' | 'auto' => (raw === 'ask' || raw === 'auto' ? raw : LIMIT_CONTINUE.defaultMode), write: (v: 'ask' | 'auto') => v, default: LIMIT_CONTINUE.defaultMode };
const LIMIT_CHOICES: readonly Choice<'ask' | 'auto'>[] = [{ value: 'ask', label: LIMIT_CONTINUE.ask }, { value: 'auto', label: LIMIT_CONTINUE.auto }];

/** One of the row's three controls: "Agent  Last used v". A value off its default can be put back from the same menu. */
function Pick({ k, name, value, options, onPick, onReset }: { k: string; name: string; value: string; options: readonly { value: string; label: string }[]; onPick(v: string): void; onReset?: (() => void) | undefined }) {
  const label = options.find((o) => o.value === value)?.label ?? value;
  const entries: MenuEntry[] = [
    ...options.map((o): MenuEntry => ({ kind: 'item', id: o.value, label: o.label, checked: o.value === value, onSelect: () => { if (o.value !== value) onPick(o.value); } })),
    ...(onReset ? [{ kind: 'separator' as const, id: 'sep' }, { kind: 'item' as const, id: 'reset', label: SETTINGS_NAV.copy.reset, onSelect: onReset }] : []),
  ];
  return (
    <span data-setting-key={k} className="inline-flex">
      <DropdownMenu label={name} align="end" entries={entries}
        trigger={(p) => (
          <Button {...p} variant="secondary" size="sm" aria-label={`${name}: ${label}`}>
            <span className="type-meta text-muted-foreground">{name}</span><span className="truncate">{label}</span><ChevronDown aria-hidden />
          </Button>
        )} />
    </span>
  );
}

/** ticket 2036: what a new chat starts with, in one row: the agent, how it opens, and the permission level. */
function NewChatRow() {
  const cli = useHomeValue<string>('newChatCli');
  const surface = useHomeValue<OpenModeId>('chatSurface');
  const trust = useTrustPick();
  const W = NEW_CHAT_CLI.rowCopy;
  return (
    <SettingRow label={W.label} help={W.help} more={trust.description}>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Pick k="newChatCli" name={W.agent} value={String(cli.value ?? '')} options={CLIS} onPick={cli.set} onReset={cli.changed ? () => cli.reset() : undefined} />
        <Pick k="chatSurface" name={W.opens} value={surface.value} options={SURFACES} onPick={(v) => surface.set(v as OpenModeId)} onReset={surface.changed ? () => surface.reset() : undefined} />
        <Pick k="rememberModeChoice" name={W.permissions} value={trust.value} options={trust.items} onPick={trust.choose} />
        {trust.confirm}
      </div>
    </SettingRow>
  );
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

export function General() {
  return (
    <Sections>
      <Section name="New chats">
        <NewChatRow />
      </Section>
      <Section name="Carry on by itself">
        <SwitchRow k="autoContinueInterrupted" more={RESTART_RESUME.setting.description} />
        <SwitchRow k="retryPassingErrors" />
        <SegmentedRow<'ask' | 'auto'> k="limitContinueMode" enc={LIMIT_MODE} options={LIMIT_CHOICES} more={LIMIT_CONTINUE.terms} />
      </Section>
      <Section name="Chats" title={LINKS_TITLE}>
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
