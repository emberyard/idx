import { TriangleAlert } from 'lucide-react';
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { START_FAILURE, type StartFailureKind } from '@idx/protocol/config-start-failure';
import { cn } from '../lib/cn';
import { copyText } from '../lib/clipboard';
import { Button } from '../ui';

/** One exit that is a plain button. */
export interface FailureExit { label: string; onClick: () => void; busy?: boolean }

/**
 * ticket 531: the one failure screen, with no store behind it (the terminal panel, tests and the connected `StartFailure` all use it).
 * Exits come in a fixed order: Retry, Fix it here, Switch, Choose another CLI, Back, Copy details. An exit that does not apply is
 * simply not passed. Enter retries and Esc goes Back, unless a button or menu has the key.
 */
export function StartFailureView({ kind = 'unknown', copy, moreExits, idPrefix = 'start-failure', hideKeys, message, cliName, retry, fix, fixBody, switchTo, chooseCli, back, details, extra, className }: {
  kind?: StartFailureKind;
  /** ticket 549: another screen (the database Recovery screen) with its own words reuses this layout; title and reason replace the kind's. */
  copy?: { title: string; reason: string } | undefined;
  /** Extra buttons placed after Fix / Switch and before Back. */
  moreExits?: ReactNode;
  idPrefix?: string;
  hideKeys?: boolean;
  /** What the CLI or host reported, shown under "Details". */
  message: string;
  cliName?: string | undefined;
  retry: FailureExit;
  /** "Fix it here": a button, an inline body (a model picker, steps), or both. Null = nothing to fix. */
  fix?: FailureExit | null | undefined;
  fixBody?: ReactNode;
  switchTo?: FailureExit | null | undefined;
  /** The CLI chip: a menu that starts a new chat on another CLI. */
  chooseCli?: ReactNode;
  back?: (() => void) | null | undefined;
  /** The text "Copy details" puts on the clipboard (defaults to title, reason and message). */
  details?: string | undefined;
  extra?: ReactNode;
  className?: string | undefined;
}) {
  // Ticket 551: a CLI that never spoke: the host's own sentence is the reason, and the CLI's last lines are open, not folded away.
  const spoken = kind === 'hung' || kind === 'garbage' || kind === 'silent-exit';
  const info = copy ?? (spoken ? { ...START_FAILURE.kinds[kind], reason: message.split('\n')[0]?.replace(/^(Start|Resume|Send) failed:\s*/, '') || START_FAILURE.kinds[kind].reason } : START_FAILURE.kinds[kind]);
  const C = START_FAILURE.copy;
  const retryRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const a = document.activeElement;
    if (!a || a === document.body) retryRef.current?.focus(); // never takes focus from a field the person is typing in
  }, []);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement;
    if (e.key === 'Escape' && back && !t.closest('[role="menu"],[role="listbox"],[role="dialog"]')) { e.preventDefault(); e.stopPropagation(); back(); return; }
    if (e.key === 'Enter' && !retry.busy && (t === e.currentTarget || t.tagName === 'DIV')) { e.preventDefault(); retry.onClick(); }
  };
  const text = details ?? [info.title, info.reason, cliName ? `CLI: ${cliName}` : null, `Reported: ${message}`].filter(Boolean).join('\n');
  return (
    <div data-testid={idPrefix} data-start-failure data-kind={kind} role="alert" tabIndex={-1} onKeyDown={onKeyDown}
      className={cn('mx-auto flex w-full max-w-prose flex-col items-center gap-3 px-gutter py-6 text-center outline-none', className)}>
      <p className="flex items-center gap-2 text-sm font-medium text-foreground">
        <TriangleAlert aria-hidden className="size-icon shrink-0 text-warning-foreground" />
        <span data-testid={`${idPrefix}-title`}>{cliName ? `${cliName}: ${info.title}` : info.title}</span>
      </p>
      <p data-testid={`${idPrefix}-reason`} className="text-xs text-muted-foreground">{info.reason}</p>
      {fixBody ? <div data-testid={`${idPrefix}-fix-body`} className="flex w-full flex-col items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-xs text-muted-foreground">{fixBody}</div> : null}
      <div data-testid={`${idPrefix}-exits`} className="flex flex-wrap items-center justify-center gap-2">
        <Button ref={retryRef} size="sm" variant="primary" data-exit="retry" disabled={retry.busy} onClick={retry.onClick}>{retry.busy ? C.retrying : retry.label}</Button>
        {fix ? <Button size="sm" variant="outline" data-exit="fix" disabled={fix.busy} onClick={fix.onClick}>{fix.label}</Button> : null}
        {switchTo ? <Button size="sm" variant="outline" data-exit="switch" disabled={switchTo.busy} onClick={switchTo.onClick}>{switchTo.label}</Button> : null}
        {chooseCli}
        {moreExits}
        {back ? <Button size="sm" variant="ghost" data-exit="back" onClick={back}>{C.back}</Button> : null}
        <Button size="sm" variant="ghost-muted" data-exit="copy" onClick={() => void copyText(text, C.copied)}>{C.copyDetails}</Button>
      </div>
      <details open={spoken && message.includes('\n')} className="max-w-full text-2xs text-muted-foreground">
        <summary className="cursor-pointer select-none">{C.details}</summary>
        <p data-testid={`${idPrefix}-message`} className="mt-1 max-w-prose select-text whitespace-pre-wrap text-left [overflow-wrap:anywhere]">{message}</p>
      </details>
      {extra}
      {hideKeys ? null : <p className="text-2xs text-muted-foreground">{back ? C.keys : C.keys.replace(' Esc goes back.', '')}</p>}
    </div>
  );
}
