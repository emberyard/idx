import { DANGER_DIALOGS, permissionModeInfo } from '#config';
import { BYPASS_HELD, bypassAsksSentence } from '@idx/protocol/config-bypass';
import { useRef } from 'react';
import { useHostSettings } from '../settings/row';
import { Button, Dialog, TextLink, Tooltip } from '../ui';
import { TriangleAlert } from 'lucide-react';
import { modeIcon } from './modeIcons';

export type BypassScope = keyof typeof DANGER_DIALOGS.bypass.scope;

/** The confirmation names Bypass with its icon and the word, in the one mode red. The bars are not repeated beside the word. */
function BypassMark() {
  const info = permissionModeInfo('bypass');
  const Icon = modeIcon(info.icon);
  return <><Icon aria-hidden className="size-icon-sm shrink-0" /><span className="font-medium">{info.label}</span></>;
}

/**
 * The Run without asking sentence, once (ticket 1190, owner 21 Nov): a notice attached to the TOP of the message box, the box's width, shown
 * the first time a chat is in that mode in this app session or when the mode is chosen. Got it and Change mode fold it into the mode chip
 * (which keeps a caution glyph and the sentence as its tooltip); "Don't show again" ends it in every chat. Never a permanent line.
 */
export function BypassNotice({ onGotIt, onChangeMode, onDismiss }: { onGotIt: () => void; onChangeMode?: () => void; onDismiss: () => void }) {
  const host = useHostSettings();
  const held = host.data?.approvalBypassHeld ?? BYPASS_HELD.defaultHeld;
  const sentence = bypassAsksSentence(held);
  return (
    <div role="note" data-bypass-notice className="flex min-w-0 items-center gap-2 rounded-xl bg-card px-3 py-2 type-meta text-muted-foreground">
      <TriangleAlert aria-hidden className="size-icon-sm shrink-0 text-foreground" />
      <Tooltip label={sentence} className="min-w-0 flex-1">
        <span data-testid="bypass-asks" className="block min-w-0 truncate text-muted-foreground">{sentence}</span>
      </Tooltip>
      <span className="flex shrink-0 items-center gap-1">
        <TextLink data-testid="bypass-notice-off" onClick={onDismiss} className="type-meta">Don't show again</TextLink>
        {onChangeMode ? <Button size="sm" variant="quiet" data-testid="bypass-change-mode" onClick={onChangeMode}>Change mode</Button> : null}
        <Button size="sm" variant="quiet" data-testid="bypass-got-it" onClick={onGotIt}>Got it</Button>
      </span>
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
      <div data-bypass-mark className={"flex items-center gap-1.5 px-4 pt-3 text-sm"}><BypassMark /></div>
      <div className="flex justify-end gap-2 p-4">
        <Button ref={cancel} variant="secondary" onClick={onCancel}>{C.cancel}</Button>
        <Button variant="danger" onClick={onConfirm}>{C.bypass.confirm}</Button>
      </div>
    </Dialog>
  );
}
