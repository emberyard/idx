import { CHAT_OPTIONS, COMPOSER, MODE_MENU, RENDERER } from '#config';
import { CHAT_SURFACE } from '@idx/protocol/config-chatstd';
import { LEAD } from '@idx/protocol/config-lead';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import { Columns3, GitBranch, Palette, Paperclip, Plus, Shield, Zap } from 'lucide-react';
import { useRef, useState } from 'react';
import { DelegateDialog } from '../orchestration/DelegateDialog';
import { useOrchBoard, useOrchestrationOn } from '../orchestration/useBoard';
import { useChatOptionControls } from './ChatOptionsPickers';
import { useIdx } from '../store/context';
import { useChatSessionId } from '../store/chatScope';
import { DropdownMenu, IconButton, Tooltip } from '../ui';

/**
 * The mode word shows only when it is not the usual one (ticket 1877); this brings it up and opens it. Both stay with this message
 * box: with chat columns open there is one per column, and the menu changes the permissions of its own chat.
 */
function openModes(form: HTMLFormElement | null | undefined, chatId: string | null): void {
  window.dispatchEvent(new CustomEvent(RENDERER.showModeChipEvent, { detail: chatId }));
  requestAnimationFrame(() => requestAnimationFrame(() => form?.querySelector<HTMLElement>('[data-picker="mode"]')?.click()));
}

/**
 * v5: the "+" at the left of the message box. Its menu holds every way to add something (Attach files), the permission mode, and fast mode
 * and output style where they work (ticket 1953: agent, account, model and effort are the model word). `onAttach` opens the file picker.
 * A started chat can also hand work to workers from here.
 */
export function ComposerPlus({ disabled, onAttach, onTry, sessionId }: { disabled?: boolean | undefined; onAttach: () => void; onTry?: (() => void) | undefined; sessionId?: string | null | undefined }) {
  const [hand, setHand] = useState(false);
  const orchOn = useOrchestrationOn();
  const chatId = useChatSessionId();
  const here = useRef<HTMLSpanElement>(null);
  const live = useIdx((s) => (chatId ? s.live[chatId] === true : false));
  const { cli, fast, style } = useChatOptionControls(live);
  const { board } = useOrchBoard(sessionId ?? null, !!sessionId && orchOn);
  const showHand = !!sessionId && orchOn && board?.child !== true;
  const leadOff = board?.leadOn === false;
  return (
    <>
      <span ref={here} hidden />
      <DropdownMenu label={COMPOSER.plusMenu} side="top" entries={[
        { kind: 'item', id: 'attach', label: COMPOSER.attachFiles, icon: Paperclip, ...(disabled ? { disabled: true } : {}), onSelect: onAttach },
        ...(showHand ? [{ kind: 'item' as const, id: 'hand', label: CHAT_SURFACE.hand, icon: GitBranch, ...(leadOff ? { disabled: true, description: LEAD.switchOff } : {}), onSelect: () => setHand(true) }] : []),
        ...(onTry ? [{ kind: 'item' as const, id: 'try-ways', label: TRY_N_WAYS.copy.menu, icon: Columns3, onSelect: onTry }] : []),
        { kind: 'item', id: 'mode', label: MODE_MENU.entry, icon: Shield, onSelect: () => openModes(here.current?.closest('form'), chatId) },
        ...(cli === 'claude' && (fast.blocked === undefined || fast.on) ? [{ kind: 'item' as const, id: 'fast', label: CHAT_OPTIONS.fastTitle, icon: Zap, checked: fast.on, description: fast.description, onSelect: fast.toggle }] : []),
        ...(style.styled ? [{ kind: 'item' as const, id: 'output-style', label: CHAT_OPTIONS.styleTitle, icon: Palette, onSelect: () => undefined,
          submenu: style.styles.map((x) => ({ kind: 'item' as const, id: `style:${x}`, label: CHAT_OPTIONS.styleLabel(x), checked: x === style.now, onSelect: () => style.set(x) })) }] : []),
      ]} trigger={(p) => (
        <Tooltip label={COMPOSER.plusMenu}>
          <IconButton {...p} label={COMPOSER.plusMenu} shape="round" size="md" variant="quiet" data-attach data-plus disabled={disabled}><Plus /></IconButton>
        </Tooltip>
      )} />
      {sessionId && hand ? <DelegateDialog open onOpenChange={setHand} mainId={sessionId} onStarted={() => setHand(false)} /> : null}
    </>
  );
}
