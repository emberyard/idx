import { CHAT_OPTIONS, CLI_FEATURES, MODELS } from '#config';
import { Brain, ChevronDown, Palette, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ChatOptions, EffortId, ModelInfo } from '../host/rpc';
import { useActions, useClient, useIdx } from '../store/context';
import { isAntigravityAgent } from '../store/profiles';
import { useChatSessionId } from '../store/chatScope';
import { Button, type MenuEntry, DropdownMenu, Tooltip } from '../ui';
import { useAccountCapabilities } from '../accounts/capabilities';
import { chipModel, isDefaultModel, useChatAgent, useChatModels } from './models';
import { DimmedChip } from './DimmedChip';
import { type ChatCli, chatCli, featureState, standardEntry } from '../chat/cliFeatures';

/*
 * ticket 202: effort, fast mode and output style of a Claude chat. Every control appears only where the CLI said the chat's model
 * supports it (SDK ModelInfo.supportsEffort / supportedEffortLevels / supportsFastMode), so an account or model without them
 * shows nothing rather than a dead control. Effort is a chip in the composer toolbar next to the model; fast mode and output
 * style are in the chat menu. Remembered per chat (host) and per project (the next new chat starts the same way).
 */
const NO_OPTIONS: ChatOptions = {};

/** The model the chat is on (an alias like `default` resolves to the CLI's default row), and the chat's current options. */
export function useChatOptionsState(): { sessionId: string | null; claude: boolean; cli: ChatCli | null; model: ModelInfo | undefined; options: ChatOptions; loaded: boolean } {
  const sessionId = useChatSessionId();
  const { agent } = useChatAgent();
  const { models, status } = useChatModels();
  const current = useIdx((s) => chipModel(s, sessionId));
  const agy = useIdx((s) => isAntigravityAgent(s.profiles.find((p) => p.id === ((sessionId ? s.sessions[sessionId]?.profileId : null) ?? s.draft.profileId))));
  const options = useIdx((s) => (sessionId ? s.sessions[sessionId]?.chatOptions : s.draft.chatOptions) ?? NO_OPTIONS);
  // ticket 499: Grok's Auto runs the model the CLI started on (marked `cliDefault`); it is not a default row of its own.
  const model = models.find((m) => m.value === current) ?? (current === MODELS.defaultAlias || current === MODELS.autoAlias ? models.find(isDefaultModel) ?? models.find((m) => m.cliDefault === true) : undefined);
  return { sessionId, claude: agent === 'claude' && !agy, cli: chatCli(agent, agy), model, options, loaded: status !== 'loading' };
}

export const effortLabel = (id: EffortId | undefined): string => (id === undefined ? CHAT_OPTIONS.effortDefault : CHAT_OPTIONS.effortLevels.find((l) => l.id === id)?.label ?? id);

/**
 * The effort control's state for a CLI (ticket 473): a menu where the model has levels, otherwise the same chip dimmed with why.
 * Ticket 499: Grok's levels are the ones it advertised for the model (`reasoningEfforts`) and are set over ACP; until its model list is known (it
 * lists them once it has run) the chip is dimmed with that reason, and so is a model that advertises none.
 */
export function effortControl(cli: ChatCli | null, model: ModelInfo | undefined, loaded: boolean): { kind: 'menu'; levels: typeof CHAT_OPTIONS.effortLevels } | { kind: 'dimmed'; reason: string } | { kind: 'none' } {
  if (cli === null) return { kind: 'none' };
  const s = featureState(cli, 'effort');
  if (!s.supported) return { kind: 'dimmed', reason: s.reason };
  const fixed = CLI_FEATURES.fixedEffortLevels[cli];
  if (fixed !== undefined) return { kind: 'menu', levels: CHAT_OPTIONS.effortLevels.filter((l) => fixed.includes(l.id)) };
  if (model === undefined) return { kind: 'dimmed', reason: !loaded ? CLI_FEATURES.effortLoading : cli === 'grok' ? CLI_FEATURES.effortGrokNotListed : CLI_FEATURES.effortNoLevels };
  const out = CLI_FEATURES.effortLeftOut[cli] ?? [];
  const levels = model.supportsEffort === true ? CHAT_OPTIONS.effortLevels.filter((l) => (model.effortLevels === undefined || model.effortLevels.includes(l.id)) && !out.includes(l.id)) : [];
  // ticket 793: a model with no effort setting hides the chip. A CLI that cannot do effort at all stays dimmed (ticket 473).
  return levels.length === 0 ? { kind: 'none' } : { kind: 'menu', levels };
}

export function EffortPicker({ compact = false, className, hideDimmed = false }: { compact?: boolean; className?: string; /** ticket 1259: the status row leaves out an effort the agent does not offer (Chat options still lists it, dimmed with the reason). */ hideDimmed?: boolean }) {
  const actions = useActions();
  const { cli, model, options, loaded } = useChatOptionsState();
  const control = effortControl(cli, model, loaded);
  if (control.kind === 'none') return null;
  if (control.kind === 'dimmed' && hideDimmed) return null;
  if (control.kind === 'dimmed') {
    // ticket 473 (D2): the chip keeps its place on every CLI.
    return (
      <DimmedChip toolbar label={`${CHAT_OPTIONS.effortTitle}: ${CLI_FEATURES.unavailable}`} reason={control.reason} data-picker="effort" className={className}>
        <Brain />{compact ? null : <span data-picker-label className="truncate">{CLI_FEATURES.effortChip}</span>}
      </DimmedChip>
    );
  }
  // ticket 499: a remembered level this model does not list (Grok models differ) reads as the default, which is what the CLI runs.
  const shown = control.levels.some((l) => l.id === options.effort) ? options.effort : undefined;
  const entries: MenuEntry[] = [
    { kind: 'label', id: 'head', label: CHAT_OPTIONS.effortTitle },
    { kind: 'item', id: 'default', label: CHAT_OPTIONS.effortDefault, description: CHAT_OPTIONS.effortDefaultHelp, checked: shown === undefined, onSelect: () => void actions.setChatOptions({ effort: null }) },
    ...control.levels.map((l): MenuEntry => ({ kind: 'item', id: l.id, label: l.label, description: l.help, checked: shown === l.id, onSelect: () => void actions.setChatOptions({ effort: l.id }) })),
  ];
  const name = `${CHAT_OPTIONS.effortTitle}: ${effortLabel(shown)}`;
  return (
    <DropdownMenu label={CHAT_OPTIONS.effortTitle} side="top" entries={entries}
      trigger={(p) => (
        <Tooltip label={name} className="min-w-0 max-w-full shrink-1000000!">
        <Button {...p} aria-label={name} variant="ghost" size="sm" look="text" data-picker="effort" className={`shrink-1000000! gap-1 px-2 text-muted-foreground min-w-(--picker-min) ${className ?? ''}`}>
          <Brain />{compact ? null : <span data-picker-label className="truncate">{effortLabel(shown)}</span>}<ChevronDown />
        </Button>
        </Tooltip>
      )} />
  );
}

/** What the chat's CLI reports about fast mode and the output styles (asked once the chat runs). */
export function useChatOptionsInfo(sessionId: string | null, live: boolean): { styles: string[]; style: string | undefined; fast: { state?: 'off' | 'cooldown' | 'on' | undefined; reason?: string | undefined } } {
  const client = useClient();
  const [info, setInfo] = useState<{ styles: string[]; style: string | undefined; fast: { state?: 'off' | 'cooldown' | 'on' | undefined; reason?: string | undefined } }>({ styles: [], style: undefined, fast: {} });
  useEffect(() => {
    if (!sessionId || !live) return;
    let on = true;
    client.call('session.chatOptionsInfo', { sessionId }).then((r) => {
      if (on && r) setInfo({ styles: r.availableOutputStyles ?? [], style: r.outputStyle, fast: { state: r.fastModeState, reason: r.fastModeDisabledReason } });
    }, () => undefined);
    return () => { on = false; };
  }, [client, sessionId, live]);
  return info;
}

/** Reasons that do not stop fast mode being turned on (the chat opts in by turning it on, or the check is still running). */
const NOT_BLOCKING = new Set(['sdk_opt_in_required', 'pending']);

/** What the chat's fast mode and output style are right now, and why either cannot be changed (shared by the chat menu and the Chat settings popover). */
export interface ChatOptionControls {
  sessionId: string | null;
  cli: ChatCli | null;
  fast: { on: boolean; blocked: string | undefined; description: string; toggle: () => void };
  style: { styled: boolean; now: string; styles: string[]; description: string; set: (style: string) => void };
}

export function useChatOptionControls(live: boolean): ChatOptionControls {
  const actions = useActions();
  const { sessionId, claude, cli, model, options, loaded } = useChatOptionsState();
  const info = useChatOptionsInfo(sessionId, live);
  const accountId = useIdx((s) => (sessionId ? s.sessions[sessionId]?.profileId : s.draft.profileId) ?? undefined);
  // ticket 278: the capability table says whether this kind of account has fast mode at all; a "no" is shown greyed with its reason.
  const fastCell = useAccountCapabilities(accountId).view('fastMode');
  const on = options.fastMode === true;
  const blocked = !claude ? undefined
    : !fastCell.enabled ? fastCell.note
    : model?.supportsFastMode !== true ? (loaded ? CLI_FEATURES.fastNoModel : CLI_FEATURES.effortLoading)
    : info.fast.reason && !NOT_BLOCKING.has(info.fast.reason) ? CHAT_OPTIONS.fastReasons[info.fast.reason] ?? CHAT_OPTIONS.fastUnavailable : undefined;
  const now = options.outputStyle ?? info.style ?? CHAT_OPTIONS.styleDefault;
  const styled = info.styles.length > 1;
  return {
    sessionId, cli,
    // ticket 497: the line under the switch says how fast mode is billed on this account (cell.billing; docs https://code.claude.com/docs/en/fast-mode).
    fast: { on, blocked, description: blocked ?? (info.fast.state === 'cooldown' ? CHAT_OPTIONS.fastCooldown : fastCell.cell.billing ?? CHAT_OPTIONS.fastHelpUnknown), toggle: () => void actions.setChatOptions({ fastMode: !on }) },
    style: {
      styled, now, styles: info.styles,
      description: styled ? CHAT_OPTIONS.styleLabel(now) : live ? CLI_FEATURES.styleOneOnly : sessionId ? CLI_FEATURES.startsNextReply : CLI_FEATURES.needsRunning,
      set: (style) => void actions.setChatOptions({ outputStyle: style === CHAT_OPTIONS.styleDefault ? null : style }),
    },
  };
}

/**
 * Chat-menu entries: Fast mode (a switch) and Output style (a list). Ticket 473 (D2): both are always listed; a CLI or model
 * without them shows the same rows dimmed with the reason, and the rows keep their place on a CLI switch.
 */
export function useChatOptionEntries(live: boolean): MenuEntry[] {
  const { sessionId, cli, fast, style } = useChatOptionControls(live);
  if (!sessionId || cli === null) return [];
  return [
    standardEntry(cli, 'fastMode', {
      kind: 'item', id: 'fast', label: CHAT_OPTIONS.fastTitle, icon: Zap, checked: fast.on, disabled: fast.blocked !== undefined && !fast.on,
      description: fast.description, onSelect: fast.toggle,
    }),
    standardEntry(cli, 'outputStyle', {
      kind: 'item', id: 'output-style', label: CHAT_OPTIONS.styleTitle, icon: Palette, disabled: !style.styled,
      description: style.description, onSelect: () => undefined,
      ...(style.styled ? { submenu: style.styles.map((s): MenuEntry => ({ kind: 'item', id: `style:${s}`, label: CHAT_OPTIONS.styleLabel(s), checked: s === style.now, onSelect: () => style.set(s) })) } : {}),
    }),
  ];
}
