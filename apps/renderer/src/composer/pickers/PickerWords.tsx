import { AGENT_CHOICE_LABEL, MODEL_SWITCHER, STATUS_STRIP } from '#config';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { CornerDownRight } from 'lucide-react';
import { memo, type RefObject, useRef } from 'react';
import { accountShortLabel, siblingsOf } from '../../accounts/shortName';
import { cn } from '../../lib/cn';
import { joinSentences } from '../../lib/format';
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
  // Near a plan limit the model word turns amber and says what is left; its hover names the window.
  const chosen = useIdx((s) => chipModel(s, chatId));
  const planChip = useLimitChip(profile, typeof chosen === 'string' ? chosen : null);
  const near = planChip && (planChip.low || planChip.reached) ? planChip : undefined;
  const { swapped, fixed, said, keys } = useModelFacts();
  // ticket 1824: an account named like its agent is not said twice. Ticket 1804: an unread list says why, not the bare word "Model".
  const summary = [agentName, accountName === agentName ? null : accountName, modelName === K.modelUnreadWord ? `${K.modelUnreadWord} ${K.modelUnreadName}` : modelName, effort].filter(Boolean).join(' \u00b7 ');
  const facts = joinSentences([swapped ? MODEL_SWITCHER.copy.ranOn(swapped.asked, swapped.ran) : null, near?.hover ?? null, fixed, said]);
  const tip = `${K.merged(summary)} (${keys})`;
  const toggle = () => { const st = useSwitcher.getState(); if (st.scope === scope) st.close(); else st.open(scope, 'search'); };
  return (
    <>
      {/* Stays mounted out of sight for its \u2325P key and its check that a new chat keeps only a model its agent offers. */}
      <span hidden><SwitchChip scope={scope} anchorRef={hiddenModel} /></span>
      <Tooltip label={near ? `${tip}. ${near.hover}` : tip} className="min-w-0 shrink">
        <Button look="text" ref={modelAnchor} variant="ghost" size="sm" data-picker="all" data-slot="pickers" data-cli={cli} data-locked={chatId !== null || undefined} aria-label={K.merged(summary)} {...(facts ? { 'aria-description': facts } : {})} aria-haspopup="dialog" aria-expanded={open}
          onClick={toggle} className="min-w-0 shrink gap-2 border-0 text-foreground shadow-none">
          {profile ? <AccountMark profile={profile} /> : null}
          {/* ticket 1370: a long name is cut in the middle with its tag kept; the hover has the whole name. */}
          <span data-picker-label data-limit-near={near ? '' : undefined} className={cn('flex min-w-6 max-w-56 shrink font-medium', near && limitTextTone(near.reached ? 'reached' : 'near'))}><ModelName text={modelName} lead={agentName} className="min-w-0" /></span>
          {/* ticket 2023: the chip says why it is amber, not only its hover. */}
          {near ? <span data-picker-left className={cn('shrink-0 whitespace-nowrap tabular-nums', limitTextTone(near.reached ? 'reached' : 'near'))}>{near.reached ? MODEL_SWITCHER.copy.short.limited : STATUS_STRIP.left(near.left)}</span> : null}
          {profile && !usualAccount ? <span data-picker-account className="min-w-0 truncate text-muted-foreground">{accountName}</span> : null}
          {swapped ? <CornerDownRight aria-hidden data-picker-ran className="size-icon-sm shrink-0" /> : null}
          {effort ? <span data-picker-effort className="shrink-0 whitespace-nowrap text-muted-foreground">{effort}</span> : null}
        </Button>
      </Tooltip>
    </>
  );
});
