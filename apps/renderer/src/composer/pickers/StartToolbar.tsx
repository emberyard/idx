import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { type RefObject, useRef } from 'react';
import { useIdx } from '../../store/context';
import { Button } from '../../ui';
import { ModePicker } from '../Pickers';
import { AccountChip } from '../switcher/AccountChip';
import { SwitchTray, switcherScope } from '../switcher/ModelSwitcher';
import { PickerWords } from './PickerWords';

/**
 * ticket 1707, 1953: the row of a new chat that opens in a terminal (a terminal draft, Antigravity): the message box's row with only what
 * works before the terminal opens. Mode on the left; the model word and, in Send's place, "Open in terminal".
 */
const K = COMPOSER_PICKERS.copy;

export function StartToolbar({ onOpen, busy, openRef, testId, label }: { onOpen: () => void; busy: boolean; openRef?: RefObject<HTMLButtonElement | null> | undefined; testId?: string; /** The button's words while it starts. */ label?: string | undefined }) {
  const projectId = useIdx((s) => s.activeProjectId);
  const scope = switcherScope(null, projectId);
  const modelChip = useRef<HTMLButtonElement>(null);
  return (
    <div role="group" aria-label="Message options" data-composer-row data-start-toolbar className="relative mt-auto flex flex-nowrap items-center gap-1.5 px-3.5 pb-2">
      <SwitchTray scope={scope} anchorRef={modelChip} typed="" takeText={() => undefined} focusComposer={() => undefined} />
      <div data-slot="mode" className="flex min-w-0 items-center"><ModePicker /></div>
      <div data-trail className="ml-auto flex min-w-0 shrink items-center gap-1.5">
        <AccountChip scope={scope} />
        <PickerWords scope={scope} modelAnchor={modelChip} />
        <span data-slot="send" className="contents">
          <Button ref={openRef} size="sm" disabled={busy} onClick={onOpen} data-send data-ready data-open-terminal {...(testId ? { 'data-testid': testId } : {})}>{label ?? K.openInTerminal}</Button>
        </span>
      </div>
    </div>
  );
}
