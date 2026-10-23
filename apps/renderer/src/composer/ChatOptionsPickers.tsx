import { CHAT_OPTIONS, MODELS } from '#config';
import { Brain, ChevronDown, Palette, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ChatOptions, EffortId, ModelInfo } from '../host/rpc';
import { useActions, useClient, useIdx } from '../store/context';
import { isAntigravity } from '../store/profiles';
import { useChatSessionId } from '../store/chatScope';
import { Button, type MenuEntry, DropdownMenu } from '../ui';
import { useAccountCapabilities } from '../accounts/capabilities';
import { chipModel, isDefaultModel, useChatAgent, useChatModels } from './models';

/*
 * ticket 202: effort, fast mode and output style of a Claude chat. Every control appears only where the CLI said the chat's model
 * supports it (SDK ModelInfo.supportsEffort / supportedEffortLevels / supportsFastMode), so an account or model without them
 * shows nothing rather than a dead control. Effort is a chip in the composer toolbar next to the model; fast mode and output
 * style are in the chat menu. Remembered per chat (host) and per project (the next new chat starts the same way).
 */
const NO_OPTIONS: ChatOptions = {};

/** The model the chat is on (an alias like `default` resolves to the CLI's default row), and the chat's current options. */
export function useChatOptionsState(): { sessionId: string | null; claude: boolean; model: ModelInfo | undefined; options: ChatOptions } {
  const sessionId = useChatSessionId();
  const { agent } = useChatAgent();
  const { models } = useChatModels();
  const current = useIdx((s) => chipModel(s, sessionId));
  const agy = useIdx((s) => isAntigravity(s.profiles.find((p) => p.id === ((sessionId ? s.sessions[sessionId]?.profileId : null) ?? s.draft.profileId))));
  const options = useIdx((s) => (sessionId ? s.sessions[sessionId]?.chatOptions : s.draft.chatOptions) ?? NO_OPTIONS);
  const model = models.find((m) => m.value === current) ?? (current === MODELS.defaultAlias || current === MODELS.autoAlias ? models.find(isDefaultModel) : undefined);
  return { sessionId, claude: agent === 'claude' && !agy, model, options };
}

export const effortLabel = (id: EffortId | undefined): string => (id === undefined ? CHAT_OPTIONS.effortDefault : CHAT_OPTIONS.effortLevels.find((l) => l.id === id)?.label ?? id);

export function EffortPicker({ compact = false, className }: { compact?: boolean; className?: string }) {
  const actions = useActions();
  const { claude, model, options } = useChatOptionsState();
  if (!claude || model?.supportsEffort !== true) return null;
  const offered = CHAT_OPTIONS.effortLevels.filter((l) => model.effortLevels === undefined || model.effortLevels.includes(l.id));
  if (offered.length === 0) return null;
  const entries: MenuEntry[] = [
    { kind: 'label', id: 'head', label: CHAT_OPTIONS.effortTitle },
    { kind: 'item', id: 'default', label: CHAT_OPTIONS.effortDefault, description: CHAT_OPTIONS.effortDefaultHelp, checked: options.effort === undefined, onSelect: () => void actions.setChatOptions({ effort: null }) },
    ...offered.map((l): MenuEntry => ({ kind: 'item', id: l.id, label: l.label, description: l.help, checked: options.effort === l.id, onSelect: () => void actions.setChatOptions({ effort: l.id }) })),
  ];
  const name = `${CHAT_OPTIONS.effortTitle}: ${effortLabel(options.effort)}`;
  return (
    <DropdownMenu label={CHAT_OPTIONS.effortTitle} side="top" entries={entries}
      trigger={(p) => (
        <Button {...p} aria-label={name} title={name} variant="ghost" data-picker="effort" className={`h-control-sm shrink-1000000! gap-1 px-2 text-muted-foreground min-w-(--picker-min) ${className ?? ''}`}>
          <Brain />{compact ? null : <span data-picker-label className="truncate">{options.effort === undefined ? CHAT_OPTIONS.effortChipDefault : effortLabel(options.effort)}</span>}<ChevronDown />
        </Button>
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

/** Chat-menu entries: Fast mode (a switch) and Output style (a list). Only for a Claude chat whose model/CLI offers them. */
export function useChatOptionEntries(live: boolean): MenuEntry[] {
  const actions = useActions();
  const { sessionId, claude, model, options } = useChatOptionsState();
  const info = useChatOptionsInfo(sessionId, live);
  const accountId = useIdx((s) => (sessionId ? s.sessions[sessionId]?.profileId : undefined));
  // ticket 278: the capability table says whether this kind of account has fast mode at all; a "no" is shown greyed with its reason.
  const fastCell = useAccountCapabilities(accountId).view('fastMode');
  if (!sessionId || !claude) return [];
  const out: MenuEntry[] = [];
  if (model?.supportsFastMode === true || !fastCell.enabled) {
    const reason = !fastCell.enabled ? fastCell.note : info.fast.reason && !NOT_BLOCKING.has(info.fast.reason) ? CHAT_OPTIONS.fastReasons[info.fast.reason] ?? CHAT_OPTIONS.fastUnavailable : undefined;
    const on = options.fastMode === true;
    out.push({
      kind: 'item', id: 'fast', label: CHAT_OPTIONS.fastTitle, icon: Zap, checked: on, disabled: reason !== undefined && !on,
      description: reason ?? (info.fast.state === 'cooldown' ? CHAT_OPTIONS.fastCooldown : CHAT_OPTIONS.fastHelp),
      onSelect: () => void actions.setChatOptions({ fastMode: !on }),
    });
  }
  if (info.styles.length > 1) {
    const now = options.outputStyle ?? info.style ?? CHAT_OPTIONS.styleDefault;
    out.push({
      kind: 'item', id: 'output-style', label: CHAT_OPTIONS.styleTitle, icon: Palette, description: CHAT_OPTIONS.styleLabel(now), onSelect: () => undefined,
      submenu: info.styles.map((s): MenuEntry => ({ kind: 'item', id: `style:${s}`, label: CHAT_OPTIONS.styleLabel(s), checked: s === now, onSelect: () => void actions.setChatOptions({ outputStyle: s === CHAT_OPTIONS.styleDefault ? null : s }) })),
    });
  }
  return out;
}
