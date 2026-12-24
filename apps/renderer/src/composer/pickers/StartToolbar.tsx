import { COMPOSER } from '#config';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { DICTATION } from '@idx/protocol/config-voice';
import { Mic, Plus } from 'lucide-react';
import { type RefObject, useRef } from 'react';
import { useElementWidth } from '../../lib/useElementWidth';
import { useIdx } from '../../store/context';
import { Button } from '../../ui';
import { DimmedChip } from '../DimmedChip';
import { ModePicker } from '../Pickers';
import { SwitchTray, switcherScope } from '../switcher/ModelSwitcher';
import { pickersFit } from '../toolbarFit';
import { PickerWords } from './PickerWords';

/**
 * ticket 1707: the composer row of a new chat that opens in a terminal (a terminal draft, Antigravity). The same slots as the message box:
 * "+" and Mode on the left; the four picker words, the mic and, in Send's place, "Open in terminal". The terminal takes text, files and
 * voice itself, so "+" and the mic keep their place, dimmed with why.
 */
const K = COMPOSER_PICKERS.copy;

export function StartToolbar({ onOpen, busy, openRef, testId, label }: { onOpen: () => void; busy: boolean; openRef?: RefObject<HTMLButtonElement | null> | undefined; testId?: string; /** The button's words while it starts. */ label?: string | undefined }) {
  const projectId = useIdx((s) => s.activeProjectId);
  const scope = switcherScope(null, projectId);
  const row = useRef<HTMLDivElement>(null);
  const modelChip = useRef<HTMLButtonElement>(null);
  const fit = pickersFit(useElementWidth(row), COMPOSER_PICKERS);
  return (
    <div ref={row} role="group" aria-label="Message options" data-composer-row data-start-toolbar className="relative mt-auto flex flex-nowrap items-center gap-1.5 px-3.5 pb-2">
      <SwitchTray scope={scope} anchorRef={modelChip} typed="" takeText={() => undefined} focusComposer={() => undefined} />
      <div data-lead className="flex shrink-0 items-center gap-1">
        <span data-slot="plus" className="contents"><DimmedChip toolbar label={COMPOSER.plusMenu} reason={K.inTerminal}><Plus /></DimmedChip></span>
        <div data-slot="mode" className="flex min-w-0 items-center"><ModePicker /></div>
      </div>
      <div data-trail className="ml-auto flex min-w-0 shrink items-center gap-1.5">
        <PickerWords scope={scope} modelAnchor={modelChip} merged={fit.merged} />
        <span data-slot="mic" className="contents"><DimmedChip toolbar label={DICTATION.copy.label} reason={K.inTerminal}><Mic /></DimmedChip></span>
        <span data-slot="send" className="contents">
          <Button ref={openRef} size="sm" disabled={busy} onClick={onOpen} data-send data-ready data-open-terminal {...(testId ? { 'data-testid': testId } : {})}>{label ?? K.openInTerminal}</Button>
        </span>
      </div>
    </div>
  );
}
