import { AGENT_CHOICE_LABEL, MODEL_SWITCHER, WORDS, keysFor } from '#config';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { ChevronDown, CornerDownRight } from 'lucide-react';
import { memo, type RefObject, useRef } from 'react';
import { accountShortLabel } from '../../accounts/shortName';
import { formatShortcut, joinSentences } from '../../lib/format';
import { useChatSessionId } from '../../store/chatScope';
import { useIdx } from '../../store/context';
import { chatCli, isAntigravityAgent, kindInfo } from '../../store/profiles';
import { Button, Tooltip } from '../../ui';
import { ModelName } from '../../ui/ModelName';
import { shortModelName } from '../models';
import { AccountMark } from '../switcher/AccountChip';
import { SwitchChip, useModelFacts, useModelLabel, useSwitcher } from '../switcher/ModelSwitcher';
import { useEffortWord } from './EffortPicker';

/**
 * ticket 1707, 1953, ticket 2057: the one model control of the message box (the agent's icon, the model, effort when one is set). One press
 * opens the one model list (switcher/ModelSwitcher): favourites and agents, their models, effort. Account and plan have their own control.
 */
const K = COMPOSER_PICKERS.copy;

const toggleList = (scope: string): void => { const st = useSwitcher.getState(); if (st.scope === scope) st.close(); else st.open(scope, 'search'); };

export const PickerWords = memo(function PickerWords({ scope, modelAnchor }: { scope: string; modelAnchor: RefObject<HTMLButtonElement | null> }) {
  const chatId = useChatSessionId();
  const session = useIdx((s) => (chatId ? s.sessions[chatId] : undefined));
  const profiles = useIdx((s) => s.profiles);
  const draftProfileId = useIdx((s) => s.draft.profileId);
  const { profile, cli } = chatCli(profiles, session, draftProfileId);
  const agent = profile ? kindInfo(profile).agent : cli;
  const agentName = isAntigravityAgent(profile) ? AGENT_CHOICE_LABEL.antigravity : (agent === 'acp' ? profile?.label : AGENT_CHOICE_LABEL[agent]) ?? AGENT_CHOICE_LABEL[cli];
  const open = useSwitcher((s) => s.scope === scope);
  const hiddenModel = useRef<HTMLButtonElement>(null);
  const effort = useEffortWord();
  const accountName = profile ? accountShortLabel(profile, profiles) : MODEL_SWITCHER.copy.account.menuLabel;
  const label = shortModelName(useModelLabel());
  // The model list is not read yet: a started chat then says its agent alone, and the hover says why (no bare word "Model").
  const unread = label === K.modelUnreadWord;
  const modelName = unread && chatId !== null ? agentName : label;
  const { swapped, fixed, said, keys } = useModelFacts();
  // ticket 1824: an account named like its agent is not said twice. Ticket 1804: an unread list says why, not the bare word "Model".
  const summary = [agentName, accountName === agentName ? null : accountName, unread ? K.modelUnreadName : modelName, effort].filter(Boolean).join(' \u00b7 ');
  const facts = joinSentences([swapped ? MODEL_SWITCHER.copy.ranOn(swapped.asked, swapped.ran) : null, fixed, said]);
  const tip = `${K.merged(summary)} (${keys})`;
  const toggle = () => toggleList(scope);
  return (
    <>
      {/* Stays mounted out of sight for its \u2325P key and its check that a new chat keeps only a model its agent offers. */}
      <span hidden><SwitchChip scope={scope} anchorRef={hiddenModel} /></span>
      <Tooltip label={tip} className="min-w-0 shrink">
        <Button look="text" ref={modelAnchor} variant="ghost" size="sm" data-picker="all" data-slot="pickers" data-cli={cli} data-locked={chatId !== null || undefined} aria-label={K.merged(summary)} {...(facts ? { 'aria-description': facts } : {})} aria-haspopup="dialog" aria-expanded={open}
          onClick={toggle} className="min-w-0 shrink gap-2 border-0 text-foreground shadow-none">
          {profile ? <AccountMark profile={profile} className="size-icon-status [&_svg]:size-icon-status" /> : null}
          {/* ticket 1370: a long name is cut in the middle with its tag kept; the hover has the whole name. */}
          <span data-picker-model className="flex min-w-6 max-w-72 shrink">
            <span data-picker-label className="flex min-w-6 max-w-56 shrink"><ModelName text={modelName} lead={agentName} className="min-w-0" /></span>
          </span>
          {swapped ? <CornerDownRight aria-hidden data-picker-ran className="size-icon-sm shrink-0" /> : null}
          {effort ? <span data-picker-effort className="shrink-0 whitespace-nowrap">{`\u00b7 ${WORDS.newChat.effort(effort)}`}</span> : null}
          <ChevronDown aria-hidden className="size-icon-sm shrink-0" />
        </Button>
      </Tooltip>
    </>
  );
});
