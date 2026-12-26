import { AGENT_CHOICE_LABEL, MODEL_SWITCHER, WORDS, keysFor } from '#config';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { ChevronDown, CornerDownRight } from 'lucide-react';
import { memo, type RefObject, useRef } from 'react';
import { accountShortLabel, siblingsOf } from '../../accounts/shortName';
import { cn } from '../../lib/cn';
import { formatShortcut, joinSentences } from '../../lib/format';
import { useChatSessionId } from '../../store/chatScope';
import { useIdx } from '../../store/context';
import { chatCli, isAntigravityAgent, kindInfo } from '../../store/profiles';
import { Button, limitTextTone, Tooltip } from '../../ui';
import { ModelName } from '../../ui/ModelName';
import { useLimitChip } from '../../usage/useLimitChip';
import { chipModel, shortModelName } from '../models';
import { AccountMark } from '../switcher/AccountChip';
import { SwitchChip, useModelFacts, useModelLabel, useSwitcher } from '../switcher/ModelSwitcher';
import { useEffortWord } from './EffortPicker';

/**
 * ticket 1707, 1953: the model word of the message box (agent mark, model, the account when it is not the usual one, effort when one is set).
 * One press opens the one model list (switcher/ModelSwitcher), which holds agents, accounts and effort.
 */
const K = COMPOSER_PICKERS.copy;

const toggleList = (scope: string): void => { const st = useSwitcher.getState(); if (st.scope === scope) st.close(); else st.open(scope, 'search'); };

/** New chat: the agent is the first chip of the row. It opens the same one list as the model word beside it. */
export const AgentWord = memo(function AgentWord({ scope }: { scope: string }) {
  const profiles = useIdx((s) => s.profiles);
  const draftProfileId = useIdx((s) => s.draft.profileId);
  const { profile, cli } = chatCli(profiles, undefined, draftProfileId);
  const agent = profile ? kindInfo(profile).agent : cli;
  const name = isAntigravityAgent(profile) ? AGENT_CHOICE_LABEL.antigravity : (agent === 'acp' ? profile?.label : AGENT_CHOICE_LABEL[agent]) ?? AGENT_CHOICE_LABEL[cli];
  return (
    <Tooltip label={`${WORDS.newChat.agent}: ${name} (${formatShortcut(keysFor('composer.model'))})`} className="min-w-0 shrink">
      <Button look="text" variant="ghost" size="sm" data-picker="agent" data-cli={cli} aria-label={`${WORDS.newChat.agent}: ${name}`} aria-haspopup="dialog" onClick={() => toggleList(scope)} className="min-w-0 shrink gap-1.5">
        {profile ? <AccountMark profile={profile} className="size-icon-status [&_svg]:size-icon-status" /> : null}
        <span className="min-w-0 truncate">{name}</span>
        <ChevronDown aria-hidden className="size-icon-sm shrink-0" />
      </Button>
    </Tooltip>
  );
});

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
  // The account is named whenever this agent has more than one here.
  const severalAccounts = profile !== undefined && siblingsOf(profile, profiles).length > 1;
  const label = shortModelName(useModelLabel());
  // The model list is not read yet: a started chat then says its agent alone, and the hover says why (no bare word "Model").
  const unread = label === K.modelUnreadWord;
  const modelName = unread && chatId !== null ? agentName : label;
  // Near a plan limit the model word turns amber and says which window and what is left of it; its hover adds the reset.
  const chosen = useIdx((s) => chipModel(s, chatId));
  const planChip = useLimitChip(profile, typeof chosen === 'string' ? chosen : null);
  const near = planChip && (planChip.low || planChip.reached) ? planChip : undefined;
  const { swapped, fixed, said, keys } = useModelFacts();
  // ticket 1824: an account named like its agent is not said twice. Ticket 1804: an unread list says why, not the bare word "Model".
  const summary = [agentName, accountName === agentName ? null : accountName, unread ? K.modelUnreadName : modelName, effort].filter(Boolean).join(' \u00b7 ');
  const facts = joinSentences([swapped ? MODEL_SWITCHER.copy.ranOn(swapped.asked, swapped.ran) : null, near?.hover ?? null, fixed, said]);
  const tip = `${K.merged(summary)} (${keys})`;
  const toggle = () => toggleList(scope);
  // A started chat names its agent here; a new chat has the agent as its own first chip (AgentWord).
  const lead = chatId !== null && !modelName.startsWith(agentName) ? agentName : null;
  return (
    <>
      {/* Stays mounted out of sight for its \u2325P key and its check that a new chat keeps only a model its agent offers. */}
      <span hidden><SwitchChip scope={scope} anchorRef={hiddenModel} /></span>
      <Tooltip label={near ? `${tip}. ${near.hover}` : tip} className="min-w-0 shrink">
        <Button look="text" ref={modelAnchor} variant="ghost" size="sm" data-picker="all" data-slot="pickers" data-cli={cli} data-locked={chatId !== null || undefined} aria-label={K.merged(summary)} {...(facts ? { 'aria-description': facts } : {})} aria-haspopup="dialog" aria-expanded={open}
          onClick={toggle} className="min-w-0 shrink gap-2 border-0 text-foreground shadow-none">
          {/* A new chat has the agent's mark on its own first chip. */}
          {profile && chatId !== null ? <AccountMark profile={profile} className="size-icon-status [&_svg]:size-icon-status" /> : null}
          {/* ticket 1370: a long name is cut in the middle with its tag kept; the hover has the whole name. */}
          <span data-picker-model className={cn('flex min-w-6 max-w-72 shrink', near && limitTextTone(near.reached ? 'reached' : 'near'))}>
            {lead ? <span data-picker-agent className="shrink-0 whitespace-pre">{`${lead} \u00b7 `}</span> : null}
            <span data-picker-label data-limit-near={near ? '' : undefined} className={cn('flex min-w-6 max-w-56 shrink', near && limitTextTone(near.reached ? 'reached' : 'near'))}><ModelName text={modelName} lead={agentName} className="min-w-0" /></span>
          </span>
          {severalAccounts && accountName !== agentName ? <span data-picker-account-words className="flex min-w-0 gap-1"><span aria-hidden className="shrink-0">{'\u00b7'}</span><span data-picker-account className="min-w-0 truncate">{accountName}</span></span> : null}
          {/* ticket 2023, 2048: the chip says why it is amber, not only its hover; the limit is the account's, so it follows the account's name. */}
          {near ? <span data-picker-left className={cn('shrink-0 whitespace-nowrap tabular-nums', limitTextTone(near.reached ? 'reached' : 'near'))}>{'\u00b7 '}<span data-picker-left-window>{near.words.slice(0, -near.figure.length)}</span>{near.words.slice(-near.figure.length)}</span> : null}
          {swapped ? <CornerDownRight aria-hidden data-picker-ran className="size-icon-sm shrink-0" /> : null}
          {effort ? <span data-picker-effort className="shrink-0 whitespace-nowrap">{`\u00b7 ${WORDS.newChat.effort(effort)}`}</span> : null}
          <ChevronDown aria-hidden className="size-icon-sm shrink-0" />
        </Button>
      </Tooltip>
    </>
  );
});
