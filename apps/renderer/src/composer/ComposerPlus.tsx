import { CHAT_SETTINGS, COMPOSER } from '#config';
import { CHAT_SURFACE } from '@idx/protocol/config-chatstd';
import { LEAD } from '@idx/protocol/config-lead';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import { Columns3, GitBranch, Paperclip, Plus, SlidersHorizontal } from 'lucide-react';
import { type RefObject, useCallback, useRef, useState } from 'react';
import { DelegateDialog } from '../orchestration/DelegateDialog';
import { useOrchBoard, useOrchestrationOn } from '../orchestration/useBoard';
import { ChatSettingsPanel } from './ChatSettings';
import { DropdownMenu, IconButton, Tooltip } from '../ui';

/**
 * v5: the "+" at the left of the message box. Its menu holds every way to add something (Attach files) and the chat's options (what the sliders chip held:
 * agent and account, model, effort, permission mode, fast mode, output style, context). `onAttach` opens the file picker.
 * A started chat can also hand work to workers from here.
 */
export function ComposerPlus({ disabled, onAttach, onTry, sessionId }: { disabled?: boolean | undefined; onAttach: () => void; onTry?: (() => void) | undefined; sessionId?: string | null | undefined }) {
  const anchor = useRef<HTMLElement | null>(null);
  const [settings, setSettings] = useState(false);
  const [hand, setHand] = useState(false);
  const close = useCallback(() => setSettings(false), []);
  const orchOn = useOrchestrationOn();
  const { board } = useOrchBoard(sessionId ?? null, !!sessionId && orchOn);
  const showHand = !!sessionId && orchOn && board?.child !== true;
  const leadOff = board?.leadOn === false;
  return (
    <>
      <DropdownMenu label={COMPOSER.plusMenu} side="top" anchorRef={anchor as RefObject<HTMLElement | null>} entries={[
        { kind: 'item', id: 'attach', label: COMPOSER.attachFiles, icon: Paperclip, ...(disabled ? { disabled: true } : {}), onSelect: onAttach },
        ...(showHand ? [{ kind: 'item' as const, id: 'hand', label: CHAT_SURFACE.hand, icon: GitBranch, ...(leadOff ? { disabled: true, description: LEAD.switchOff } : {}), onSelect: () => setHand(true) }] : []),
        ...(onTry ? [{ kind: 'item' as const, id: 'try-ways', label: TRY_N_WAYS.copy.menu, icon: Columns3, onSelect: onTry }] : []),
        { kind: 'item', id: 'chat-settings', label: CHAT_SETTINGS.title, icon: SlidersHorizontal, onSelect: () => setSettings(true) },
      ]} trigger={(p) => (
        <Tooltip label={COMPOSER.plusMenu}>
          <IconButton {...p} ref={(el) => { p.ref(el); anchor.current = el; }} label={COMPOSER.plusMenu} shape="round" size="md" variant="quiet" data-attach data-plus disabled={disabled}><Plus /></IconButton>
        </Tooltip>
      )} />
      {settings ? <ChatSettingsPanel anchor={anchor as RefObject<HTMLElement | null>} onClose={close} side="top" align="start" /> : null}
      {sessionId && hand ? <DelegateDialog open onOpenChange={setHand} mainId={sessionId} onStarted={() => setHand(false)} /> : null}
    </>
  );
}
