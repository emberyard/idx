import { DANGER_DIALOGS, permissionModeInfo } from '#config';
import { useRef } from 'react';
import { Button, Dialog } from '../ui';
import { modeIcon } from './modeIcons';

export type BypassScope = keyof typeof DANGER_DIALOGS.bypass.scope;

/** The confirmation names the mode with its icon and the word. The bars are not repeated beside the word. */
function BypassMark() {
  const info = permissionModeInfo('bypass');
  const Icon = modeIcon(info.icon);
  return <><Icon aria-hidden className="size-icon-sm shrink-0" /><span className="font-medium">{info.label}</span></>;
}

/** The confirmation before this mode, asked from Settings and the project Trust dialog. */
export function BypassConfirm({ open, onCancel, onConfirm, scope }: { open: boolean; onCancel(): void; onConfirm(): void; scope: BypassScope }) {
  const cancel = useRef<HTMLButtonElement>(null);
  const C = DANGER_DIALOGS;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onCancel(); }} severity="danger" title={C.bypass.title(C.bypass.scope[scope])} description={C.bypass.body}
      initialFocusRef={cancel}>
      <div data-bypass-mark className={"flex items-center gap-1.5 px-4 pt-3 text-sm"}><BypassMark /></div>
      <div className="flex justify-end gap-2 p-4">
        <Button ref={cancel} variant="secondary" onClick={onCancel}>{C.cancel}</Button>
        <Button variant="danger" solid onClick={onConfirm}>{C.bypass.confirm}</Button>
      </div>
    </Dialog>
  );
}
