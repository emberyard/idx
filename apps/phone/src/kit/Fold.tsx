import { useId, useState, type HTMLAttributes, type ReactNode } from 'react';

/**
 * The phone disclosure. A button, not a raw details element, so the kit is the only control.
 * `open` is controlled when passed; otherwise the first click is remembered here.
 * A closed panel is not rendered, so its controls are not tabbable, a screen reader skips it and a long diff costs nothing.
 * `retain` keeps a small panel in the page (clipped, inert and hidden from readers) when something must still read it.
 * `data-open` is what the screen styles key off.
 */
export const FOLD_VARIANTS = ['default'] as const;

export function Disclosure({
  className, summary, summaryClassName, summaryTestId, summaryTitle, retain = false, children, open: openProp, defaultOpen = false, onOpenChange, ...rest
}: HTMLAttributes<HTMLDivElement> & {
  summary: ReactNode;
  summaryClassName?: string | undefined;
  summaryTestId?: string | undefined;
  summaryTitle?: string | undefined;
  retain?: boolean | undefined;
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
      {open || retain ? <div id={panelId} data-fold-panel {...(open ? {} : { inert: true, 'aria-hidden': true })}>{children}</div> : null}
    </div>
  );
}
