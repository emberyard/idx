import { SHELL_MODE } from '#config';
import { SquareTerminal } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Button } from '../ui';

/**
 * ticket 357: the first time a command is about to run from the message box, say what shell mode does and ask once. Nothing has run
 * yet; Cancel leaves the command in the box. Esc cancels; focus starts on Run it so Enter, Enter runs it.
 */
export function ShellFirstUse({ folder, onRun, onCancel }: { folder: string; onRun: () => void; onCancel: () => void }) {
  const C = SHELL_MODE.copy;
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { root.current?.querySelector<HTMLElement>('[data-run]')?.focus({ preventScroll: true }); }, []);
  return (
    <div ref={root} role="alertdialog" aria-labelledby="shell-first-title" aria-describedby="shell-first-detail" data-testid="shell-first-use"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); } }}
      className="mb-2 flex items-start gap-3 rounded-lg border border-border bg-muted px-3 py-2.5 text-xs text-muted-foreground">
      <SquareTerminal aria-hidden className="mt-0.5 size-icon shrink-0" />
      <div className="min-w-0 flex-1">
        <p id="shell-first-title" className="font-medium text-foreground">{C.firstUseTitle}</p>
        <p id="shell-first-detail" className="mt-0.5">{C.firstUseDetail(folder)}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button data-run size="xs" variant="primary" onClick={onRun}>{C.firstUseRun}</Button>
        <Button size="xs" variant="ghost-muted" onClick={onCancel}>{C.firstUseCancel}</Button>
      </div>
    </div>
  );
}
