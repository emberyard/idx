import { AGENT_CHOICE_LABEL, MODEL_SWITCHER } from '#config';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { memo, type RefObject, useRef } from 'react';
import { accountShortLabel, siblingsOf } from '../../accounts/shortName';
import { cn } from '../../lib/cn';
import { useChatSessionId } from '../../store/chatScope';
import { useIdx } from '../../store/context';
import { chatCli, isAntigravityAgent, kindInfo } from '../../store/profiles';
import { Button, limitTextTone, Tooltip } from '../../ui';
import { useLimitChip } from '../../usage/useLimitChip';
import { chipModel, shortModelName } from '../models';
import { AccountMark } from '../switcher/AccountChip';
import { SwitchChip, useModelLabel, useSwitcher } from '../switcher/ModelSwitcher';
import { useEffortWord } from './EffortPicker';

/**
 * ticket 1707, 1953: the model word of the message box (agent mark, model, the account when it is not the usual one, effort when one is set).
 * One press opens the one model list (switcher/ModelSwitcher), which holds agents, accounts and effort.
 */
const K = COMPOSER_PICKERS.copy;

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
  const usualAccount = profile === undefined || siblingsOf(profile, profiles)[0]?.id === profile.id;
  const modelName = shortModelName(useModelLabel());
  // Near a plan limit the model word turns amber; its hover names the window and what is left.
  const chosen = useIdx((s) => chipModel(s, chatId));
  const planChip = useLimitChip(profile, typeof chosen === 'string' ? chosen : null);
  const near = planChip && (planChip.low || planChip.reached) ? planChip : undefined;
  const summary = [agentName, accountName, modelName, effort].filter(Boolean).join(' \u00b7 ');
  const toggle = () => { const st = useSwitcher.getState(); if (st.scope === scope) st.close(); else st.open(scope, 'search'); };
  return (
    <>
      {/* Stays mounted out of sight for its \u2325P key and its check that a new chat keeps only a model its agent offers. */}
      <span hidden><SwitchChip scope={scope} anchorRef={hiddenModel} /></span>
      <Tooltip label={near ? `${K.merged(summary)}. ${near.hover}` : K.merged(summary)} className="min-w-0 shrink">
        <Button look="text" ref={modelAnchor} variant="ghost" size="sm" data-picker="all" data-slot="pickers" data-cli={cli} aria-label={K.merged(summary)} {...(near ? { 'aria-description': near.hover } : {})} aria-haspopup="dialog" aria-expanded={open}
          onClick={toggle} className="min-w-0 shrink gap-2 border-0 text-foreground shadow-none">
          {profile ? <AccountMark profile={profile} /> : null}
          <span data-picker-label data-limit-near={near ? '' : undefined} className={cn('min-w-6 truncate font-medium whitespace-nowrap', near && limitTextTone(near.reached ? 'reached' : 'near'))}>{modelName}</span>
          {profile && !usualAccount ? <span data-picker-account className="min-w-0 truncate text-muted-foreground">{accountName}</span> : null}
          {effort ? <span data-picker-effort className="shrink-0 whitespace-nowrap text-muted-foreground">{effort}</span> : null}
        </Button>
      </Tooltip>
    </>
  );
});
