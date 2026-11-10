import { DANGER_DIALOGS, MENU_DANGER, permissionModeInfo } from '#config';
import { useRef } from 'react';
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

/** The line above the message box while a chat is in Bypass: red, with the shield-alert icon, the bars and the word. Never only colour. */
export function BypassLine() {
  return (
    <p role="status" data-bypass-line className={`mb-2 flex items-center gap-1.5 px-1 text-xs ${modeClass('bypass', 'text')}`}>
      <BypassMark /><span aria-hidden>·</span><span className="min-w-0">{MENU_DANGER.bypass}</span>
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
        <Button ref={cancel} variant="outline" onClick={onCancel}>{C.cancel}</Button>
        <Button variant="destructive" onClick={onConfirm}>{C.bypass.confirm}</Button>
      </div>
    </Dialog>
  );
}
