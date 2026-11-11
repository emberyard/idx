import { DANGER_DIALOGS, permissionModeInfo } from '#config';
import { BYPASS_ASKS_CHOOSE, BYPASS_HELD, bypassAsksSentence } from '@idx/protocol/config-bypass';
import { useRef } from 'react';
import { useHostSettings } from '../settings/row';
import { useActionsOr } from '../store/context';
import { Button, Dialog } from '../ui';
import { ModeGlyph, modeClass } from '../ui/ModeGlyph';
import { modeIcon } from './modeIcons';

export type BypassScope = keyof typeof DANGER_DIALOGS.bypass.scope;

/** ticket 1171: the Bypass mark: its own icon, the full four bars and the word, in the one mode red. Used by the confirmation and the line above the box. */
function BypassMark() {
  const info = permissionModeInfo('bypass');
  const Icon = modeIcon(info.icon);
  return <><Icon aria-hidden className="size-icon-sm shrink-0" /><ModeGlyph mode="bypass" /><span className="font-medium">{info.label}</span></>;
}

/**
 * The notice above the message box while a chat is in Bypass: a red band with the shield-alert icon, the bars and the word, then the whole sentence
 * (it wraps, it is never cut off). The box under it wears a red edge too (`data-mode="bypass"`), so the mode reads at a glance. Never only colour.
 */
export function BypassLine() {
  const host = useHostSettings();
  const actions = useActionsOr();
  const held = host.data?.approvalBypassHeld ?? BYPASS_HELD.defaultHeld;
  const sentence = bypassAsksSentence(held);
  return (
    <p role="status" data-bypass-line className={`mb-2 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 rounded-md bg-danger-surface px-3 py-2 text-sm text-pretty ${modeClass('bypass', 'text')}`}>
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap"><BypassMark /></span><span aria-hidden>·</span>
      <span className="min-w-0 flex-1 basis-60" data-testid="bypass-asks">{sentence}</span>
      {held.length === 0 ? (
        <Button variant="ghost" size="sm" data-testid="bypass-choose-hold"
          onClick={() => actions?.openSettings('permissions', { reveal: { key: 'approvalBypassHeld' } })}><span className="underline">{BYPASS_ASKS_CHOOSE}</span></Button>
      ) : null}
    </p>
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
