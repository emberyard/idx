import { DANGER_DIALOGS, permissionModeInfo } from '#config';
import { BYPASS_HELD, bypassAsksSentence } from '@idx/protocol/config-bypass';
import { useRef } from 'react';
import { useHostSettings } from '../settings/row';
import { Button, Dialog, Notice, TextLink } from '../ui';
import { modeClass } from '../ui/ModeGlyph';
import { modeIcon } from './modeIcons';

export type BypassScope = keyof typeof DANGER_DIALOGS.bypass.scope;

/** The confirmation names Bypass with its icon and the word, in the one mode red. The bars are not repeated beside the word. */
function BypassMark() {
  const info = permissionModeInfo('bypass');
  const Icon = modeIcon(info.icon);
  return <><Icon aria-hidden className="size-icon-sm shrink-0" /><span className="font-medium">{info.label}</span></>;
}

/**
 * ticket 1190: the Bypass sentence, once. A small notice above the box the first time a chat is in Bypass, with a close
 * and "Don't show again". Both store the dismissal (the default is to show it once). Never a permanent red band.
 */
export function BypassNotice({ onDismiss }: { onDismiss: () => void }) {
  const host = useHostSettings();
  const held = host.data?.approvalBypassHeld ?? BYPASS_HELD.defaultHeld;
  const sentence = bypassAsksSentence(held);
  return (
    <div className="mb-2" data-bypass-notice>
      <Notice variant="info" onDismiss={onDismiss} dismissLabel="Close" className="items-center"
        action={<TextLink data-testid="bypass-notice-off" onClick={onDismiss}>Don't show again</TextLink>}>
        <span data-testid="bypass-asks">{sentence}</span>
      </Notice>
    </div>
  );
}

/** The one confirmation before Bypass, asked from the composer, Settings and the project Trust dialog (ticket 586: one wording). */
export function BypassConfirm({ open, onCancel, onConfirm, scope }: { open: boolean; onCancel(): void; onConfirm(): void; scope: BypassScope }) {
  const cancel = useRef<HTMLButtonElement>(null);
  const C = DANGER_DIALOGS;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onCancel(); }} severity="danger" title={C.bypass.title(C.bypass.scope[scope])} description={C.bypass.body}
      initialFocusRef={cancel}>
      <div data-bypass-mark className={`flex items-center gap-1.5 px-4 pt-3 text-sm ${modeClass('bypass', 'text')}`}><BypassMark /></div>
      <div className="flex justify-end gap-2 p-4">
        <Button ref={cancel} variant="secondary" onClick={onCancel}>{C.cancel}</Button>
        <Button variant="danger" onClick={onConfirm}>{C.bypass.confirm}</Button>
      </div>
    </Dialog>
  );
}
