import { MCP } from '#config';
import { Button } from './Button';
import { ErrorIcon } from './icons';

/** ticket 2017: a small part of a panel that did not load: what happened and Try again, in one place and one form. */
export function FailedLine({ text, onRetry, className }: { text: string; onRetry: () => void; className?: string }) {
  return (
    <div role="alert" data-failed-line className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-danger-text ${className ?? ''}`}>
      <p className="min-w-0 wrap-anywhere"><ErrorIcon aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{text}</p>
      <Button size="xs" variant="quiet" onClick={onRetry}>{MCP.copy.tryAgain}</Button>
    </div>
  );
}
