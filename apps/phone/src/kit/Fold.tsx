import { useId, useState, type HTMLAttributes, type ReactNode } from 'react';

/**
 * The phone disclosure. A button, not a raw details element, so the kit is the only control.
 * `open` is controlled when passed; otherwise the first click is remembered here.
 * The panel stays mounted when closed (a failure report and a settings fact are still in the page)
 * and is clipped until the button opens it. `data-open` is what the screen styles key off.
 */
export const FOLD_VARIANTS = ['default'] as const;

export function Disclosure({
  className, summary, summaryClassName, summaryTestId, summaryTitle, children, open: openProp, defaultOpen = false, onOpenChange, ...rest
}: HTMLAttributes<HTMLDivElement> & {
  summary: ReactNode;
  summaryClassName?: string | undefined;
  summaryTestId?: string | undefined;
  summaryTitle?: string | undefined;
  open?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  onOpenChange?: (open: boolean) => void;
}) {
  const [local, setLocal] = useState(defaultOpen);
  const open = openProp ?? local;
  const panelId = useId();
  return (
    <div {...rest} data-kit="fold" data-variant="default" data-fold="" data-open={open || undefined} className={className}>
      <button type="button" data-fold-summary aria-expanded={open} aria-controls={panelId} className={summaryClassName} data-testid={summaryTestId} title={summaryTitle} onClick={() => {
        const next = !open;
        onOpenChange?.(next);
        if (openProp === undefined) setLocal(next);
      }}>{summary}</button>
      <div id={panelId} data-fold-panel inert={!open} aria-hidden={!open}>{children}</div>
    </div>
  );
}
