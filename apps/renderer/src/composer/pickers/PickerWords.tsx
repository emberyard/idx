import { AGENT_CHOICE_LABEL, MODEL_SWITCHER } from '#config';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { Plus, Search } from 'lucide-react';
import { memo, type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import type { Profile } from '../../host/rpc';
import { MeteredConfirm } from '../../accounts/parts';
import { accountShortLabel, siblingsOf } from '../../accounts/shortName';
import { cn } from '../../lib/cn';
import { useChatSessionId } from '../../store/chatScope';
import { useActions, useIdx } from '../../store/context';
import { chatCli, isAntigravityAgent } from '../../store/profiles';
import { Button, limitTextTone, Popover, Row, Tooltip } from '../../ui';
import { useLimitChip } from '../../usage/useLimitChip';
import { chipModel, isAutoChoice, shortModelName, useChatModels } from '../models';
import { menuFor } from '../switcher/switcherModel';
import { needsBilledConfirm } from '../billedModel';
import { besideAlias, useModelSeen, useMovedNotices } from '../modelSeen';
import { accountControlShown } from '../switcher/accountChoices';
import { AccountList, AccountMark, useAccountChoices, type AccountChoices } from '../switcher/AccountChip';
import { SwitchChip, useModelLabel, useSwitcher } from '../switcher/ModelSwitcher';
import { EffortList, useEffortWord } from './EffortPicker';
import { HandOff, HarnessList, useHarnessChoices } from './HarnessPicker';
import { type PickerId, usePickers } from './pickerState';

/**
 * ticket 1707: the four picker words, "Harness · Account · Model · Effort", one quiet group on the right of the composer row, the same for
 * every harness. Each word opens its own picker. Narrow (`merged`): one chip (harness mark, model, effort) that opens the four side by side.
 */
const P = COMPOSER_PICKERS;
const K = P.copy;
const MENU_MARGIN = 8;

const wordClass = 'min-w-0 shrink gap-1.5 border-0 text-muted-foreground shadow-none hover:text-foreground aria-expanded:text-foreground';
/** ticket 1830: one equal gap each side, so every dot sits centred between its two words. */
const Dot = () => <span aria-hidden className="mx-0.5 shrink-0 text-subtle-foreground">{'·'}</span>;

function Word({ id, label, value, open, onClick, anchor, children, dimmed = false, reason }: {
  id: Exclude<PickerId, 'all'>; label: string; value: string; open: boolean; onClick: () => void; anchor: RefObject<HTMLButtonElement | null>; children?: ReactNode; dimmed?: boolean; reason?: string | null | undefined;
}) {
  const aria = K.wordAria(label, value);
  return (
    <Tooltip label={reason ? `${aria}. ${reason}` : aria} className="min-w-0 shrink">
      <Button look="text" ref={anchor} variant="ghost" size="sm" data-picker={id} data-slot={id} data-dimmed={dimmed || undefined} aria-label={aria} aria-haspopup="dialog" aria-expanded={open}
        {...(reason ? { 'aria-description': reason } : {})} onClick={onClick} className={cn(wordClass, dimmed && 'text-subtle-foreground')}>
        {children}
        <span data-picker-label className="min-w-6 truncate whitespace-nowrap">{value}</span>
      </Button>
    </Tooltip>
  );
}

/** The panel a word opens: anchored to it, one width, scrolls inside. */
function Panel({ open, anchor, label, width, onClose, children, side }: { open: boolean; anchor: RefObject<HTMLElement | null>; label: string; width: number; onClose: () => void; children: ReactNode; side: 'top' | 'bottom' }) {
  return (
    <Popover open={open} onOpenChange={(o) => { if (!o) onClose(); }} anchorRef={anchor} label={label} side={side} align="end" className="p-0">
      <div style={{ width: `min(calc(100vw - ${2 * MENU_MARGIN}px), ${width}px)` }} className="flex max-h-[60vh] flex-col overflow-y-auto">{children}</div>
    </Popover>
  );
}

function AccountPanelBody({ scope, choices, onDone, compact = false }: { scope: string; choices: AccountChoices; onDone: () => void; compact?: boolean }) {
  const actions = useActions();
  const box = useRef<HTMLDivElement>(null);
  const started = choices.chatId !== null;
  const focusOther = () => box.current?.querySelector<HTMLElement>('[data-account-row]:not([data-in-use])')?.focus();
  return (
    <div ref={box} data-account-picker>
      <AccountList choices={choices} onPicked={onDone}
        heading={(g) => (
          <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
            <span className="truncate">{K.accountsOf(g.name)}</span>
            {started && !compact ? <span className="shrink-0 text-subtle-foreground">{K.switchingMoves}</span> : null}
          </span>
        )}
        footer={compact ? null : (
          <>
            <div className="mt-1 border-t border-border px-1 pt-1">
              <Row variant="list" size="sm" title={K.addAccount} leading={<Plus aria-hidden className="size-icon-sm" />} onClick={() => { onDone(); actions.openSettings('profiles'); }} controlProps={{ 'data-testid': 'add-account' }} />
            </div>
            {started ? <HandOff scope={scope} from="account" onDone={onDone} onMove={focusOther} choices={choices} /> : null}
          </>
        )} />
    </div>
  );
}

/** The model column of the narrow panel: the few models the chip would show first, then "Search models" (the whole model picker). */
function ModelColumn({ scope, onDone }: { scope: string; onDone: () => void }) {
  const actions = useActions();
  const chatId = useChatSessionId();
  const profiles = useIdx((s) => s.profiles);
  const session = useIdx((s) => (chatId ? s.sessions[chatId] : undefined));
  const draftProfileId = useIdx((s) => s.draft.profileId);
  const projectId = useIdx((s) => s.activeProjectId);
  const { profile, cli } = chatCli(profiles, session, draftProfileId);
  const agy = isAntigravityAgent(profile);
  const cliName = agy ? AGENT_CHOICE_LABEL.antigravity : AGENT_CHOICE_LABEL[cli];
  const current = useIdx((s) => chipModel(s, chatId));
  const { models, provider, custom } = useChatModels();
  const menu = menuFor({ provider, agent: agy ? 'antigravity' : cli, cliName }, models, custom);
  const rows = [menu.auto, ...menu.rows.filter((r) => r.value !== menu.auto.value)];
  const head = rows.slice(0, P.narrowModelRows);
  const cur = rows.find((r) => r.value === current);
  const shown = cur && !head.includes(cur) ? [...head.slice(0, -1), cur] : head;
  // ticket 1860: which exact model an alias answers as, and once when that moved on.
  const seen = useModelSeen(profile?.id);
  const own = cli === 'claude' && !agy && profile ? profile.id : null;
  const notices = useMovedNotices(seen, own ? [{ id: own }] : []);
  const named = (label: string, value: string): string => [label, own ? besideAlias(label, value, seen[own]) : null].filter(Boolean).join(' ');
  const openAll = () => { onDone(); useSwitcher.getState().open(scope, 'search'); };
  const pick = (value: string) => { if (needsBilledConfirm(menu, value, projectId)) { openAll(); return; } void actions.setModel(value); };
  return (
    <div data-model-column className="flex min-w-0 flex-col py-1">
      <Row variant="list" size="sm" title={K.searchModels} leading={<Search aria-hidden className="size-icon-sm" />} onClick={openAll} controlProps={{ 'data-testid': 'narrow-search-models' }} />
      {notices.map((n) => <p key={n.key} data-model-moved className="px-3 py-1 type-meta text-muted-foreground">{n.text}</p>)}
      <div role="radiogroup" aria-label={K.model} className="flex flex-col">
        {shown.map((r) => {
          const on = r.value === current || (r === menu.auto && isAutoChoice(current, menu));
          return <Row key={r.value} variant="selectable" size="sm" title={named(shortModelName(r.label), r.value)} selected={on} onClick={() => pick(r.value)} controlProps={{ role: 'radio', 'aria-checked': on, 'data-model-row': r.value }} />;
        })}
      </div>
    </div>
  );
}

const Column = ({ title, children }: { title: string; children: ReactNode }) => (
  <section aria-label={title} className="flex min-w-0 flex-col border-border not-first:border-l">
    <p className="px-3 pt-2 type-meta font-medium text-muted-foreground">{title}</p>
    {children}
  </section>
);

export const PickerWords = memo(function PickerWords({ scope, modelAnchor, merged, calm = false, brief = false }: { scope: string; modelAnchor: RefObject<HTMLButtonElement | null>; merged: boolean; /** ticket 1877: name the account when it is not the agent's first one. */ calm?: boolean; /** ticket 1908 Quick entry: agent and model only (the account when it is not the usual one). */ brief?: boolean }) {
  const chatId = useChatSessionId();
  const which = usePickers((s) => (s.scope === scope ? s.which : null));
  const toggle = (id: PickerId) => { useSwitcher.getState().close(); usePickers.getState().toggle(scope, id); };
  const close = () => usePickers.getState().close();
  // A composer that goes away (another chat in front, a closed column) takes its open picker with it.
  useEffect(() => () => { if (usePickers.getState().scope === scope) usePickers.getState().close(); }, [scope]);
  const h = useHarnessChoices();
  const choices = useAccountChoices({ ownAgentOnly: true });
  const effort = useEffortWord();
  const modelOpen = useSwitcher((s) => s.scope === scope);
  const [askMetered, setAskMetered] = useState<Profile | null>(null);
  const actions = useActions();
  const harnessRef = useRef<HTMLButtonElement>(null);
  const accountRef = useRef<HTMLButtonElement>(null);
  const effortRef = useRef<HTMLButtonElement>(null);
  const hiddenModel = useRef<HTMLButtonElement>(null);
  const side = chatId === null ? 'bottom' : 'top';
  const accountName = h.profile ? accountShortLabel(h.profile, h.profiles) : MODEL_SWITCHER.copy.account.menuLabel;
  const sameAsHarness = h.profile !== undefined && accountName.trim().toLowerCase() === h.name.trim().toLowerCase() && !accountControlShown(h.profiles, h.profile);
  const usualAccount = h.profile === undefined || siblingsOf(h.profile, h.profiles)[0]?.id === h.profile.id;
  const mark = h.profile ? <AccountMark profile={h.profile} /> : null;
  const modelName = shortModelName(useModelLabel());
  // Near a plan limit the model word turns amber; its hover names the window and what is left.
  const chosen = useIdx((s) => chipModel(s, chatId));
  const planChip = useLimitChip(h.profile, typeof chosen === 'string' ? chosen : null);
  const near = planChip && (planChip.low || planChip.reached) ? planChip : undefined;
  const dialogs = (
    <>
      {choices.dialogs}
      <MeteredConfirm account={askMetered} open={askMetered !== null} onCancel={() => setAskMetered(null)}
        onConfirm={() => { const m = askMetered; setAskMetered(null); if (m) void actions.confirmMetered(m.id).then((ok) => { if (ok) actions.setDraftProfile(m.id); }); }} />
    </>
  );

  if (merged) {
    const summary = [h.name, accountName, modelName, effort.word].filter(Boolean).join(' · ');
    return (
      <>
        {/* The model word stays mounted (its ⌥P key and its check that a new chat keeps only a model its harness offers), out of sight. */}
        <span hidden><SwitchChip scope={scope} anchorRef={hiddenModel} /></span>
        <Tooltip label={near ? `${K.merged(summary)}. ${near.hover}` : K.merged(summary)} className="min-w-0 shrink">
          <Button look="text" ref={modelAnchor} variant="ghost" size="sm" data-picker="all" data-slot="pickers" data-merged aria-label={K.merged(summary)} {...(near ? { 'aria-description': near.hover } : {})} aria-haspopup="dialog" aria-expanded={which === 'all' || modelOpen}
            onClick={() => toggle('all')} className={cn(wordClass, 'gap-2 text-foreground')}>
            {mark}
            <span data-picker-label data-limit-near={near ? '' : undefined} className={cn('min-w-6 truncate font-medium whitespace-nowrap', near && limitTextTone(near.reached ? 'reached' : 'near'))}>{modelName}</span>
            {calm && h.profile && !usualAccount ? <span data-picker-account className="min-w-0 truncate text-muted-foreground">{accountName}</span> : null}
            <span className={cn('shrink-0 whitespace-nowrap', effort.dimmed ? 'text-subtle-foreground' : 'text-muted-foreground')}>{effort.word}</span>
          </Button>
        </Tooltip>
        <Popover open={which === 'all'} onOpenChange={(o) => { if (!o) close(); }} anchorRef={modelAnchor} label={K.group} side={side} align="end" className="p-0">
          <div data-pickers-panel style={{ width: `min(calc(100vw - ${2 * MENU_MARGIN}px), ${P.widths.panel}px)` }} className="flex max-h-[70vh] flex-col overflow-y-auto">
            <div className="grid grid-cols-4">
              <Column title={K.harness}><HarnessList scope={scope} compact onDone={close} choices={choices} askMetered={setAskMetered} /></Column>
              <Column title={K.account}><AccountPanelBody scope={scope} choices={choices} onDone={close} compact /></Column>
              <Column title={K.model}><ModelColumn scope={scope} onDone={close} /></Column>
              <Column title={K.effort}><EffortList onDone={() => undefined} /></Column>
            </div>
          </div>
        </Popover>
        {dialogs}
      </>
    );
  }

  return (
    <div role="group" aria-label={K.group} data-picker-words className="flex min-w-0 shrink items-center gap-0">
      <Word id="harness" label={K.harness} value={h.name} open={which === 'harness'} onClick={() => toggle('harness')} anchor={harnessRef}>{mark}</Word>
      {/* ticket 1824: the only account is named like its harness ("Gemini · Gemini · Gemini 4 Neon"): the account word adds nothing, so it is left out (with several accounts it stays: it is how one is chosen). */}
      {sameAsHarness || (brief && usualAccount) ? null : <><Dot /><Word id="account" label={K.account} value={accountName} open={which === 'account'} onClick={() => toggle('account')} anchor={accountRef} /></>}
      <Dot />
      <SwitchChip scope={scope} anchorRef={modelAnchor} />
      {brief ? null : <><Dot /><Word id="effort" label={K.effort} value={effort.word} open={which === 'effort'} onClick={() => toggle('effort')} anchor={effortRef} dimmed={effort.dimmed} reason={effort.reason} /></>}
      <Panel open={which === 'harness'} anchor={harnessRef} label={K.harness} width={P.widths.harness} onClose={close} side={side}>
        <HarnessList scope={scope} onDone={close} choices={choices} askMetered={setAskMetered} />
      </Panel>
      <Panel open={which === 'account'} anchor={accountRef} label={K.account} width={P.widths.account} onClose={close} side={side}>
        <AccountPanelBody scope={scope} choices={choices} onDone={close} />
      </Panel>
      <Panel open={which === 'effort'} anchor={effortRef} label={K.effort} width={P.widths.effort} onClose={close} side={side}>
        <EffortList onDone={close} />
      </Panel>
      {dialogs}
    </div>
  );
});
