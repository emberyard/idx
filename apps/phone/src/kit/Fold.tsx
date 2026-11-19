import { useState, type HTMLAttributes, type ReactNode } from 'react';

/**
 * IDX-1217: the phone disclosure. A button, not a `<details>`, so the kit is the only control.
 * `open` is controlled when passed; otherwise the first click is remembered here.
 * `data-open` is the old `[open]` attribute the screen styles already key off.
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
  return (
    <div {...rest} data-kit="fold" data-variant="default" data-fold="" data-open={open || undefined} className={className}>
      <button type="button" data-fold-summary aria-expanded={open} className={summaryClassName} data-testid={summaryTestId} title={summaryTitle} onClick={() => {
        const next = !open;
        onOpenChange?.(next);
        if (openProp === undefined) setLocal(next);
      }}>{summary}</button>
      {open ? <div data-fold-panel>{children}</div> : null}
    </div>
  );
}
