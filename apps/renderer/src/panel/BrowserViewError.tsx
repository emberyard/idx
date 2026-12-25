import { ExternalLink, FolderOpen } from 'lucide-react';
import { BROWSER_LOAD } from '#config';
import type { BrowserTab } from '../host/preload';
import { Button, EmptyState, Tooltip } from '../ui';
import { addressTag, isWebUrl, pathOfFileUrl, subjectOf } from './addressInfo';
import { RetryIcon, WarnIcon } from '../ui/icons';

/**
 * Ticket 524: shown in place of the page when it failed to load, was refused, or loaded empty. Plain words from
 * BROWSER_LOAD (never a white panel), the address, and what can be done: Try again, Open in default browser (web pages only),
 * Copy URL, and for a missing local file Show the folder.
 */
export function BrowserViewError({ error, onRetry, onAskStart, onOpenExternal, onCopy, onReveal }: {
  error: NonNullable<BrowserTab['error']>; onRetry(): void; /** ticket 2008: given only where a chat with a message box is beside the panel. */ onAskStart?: (() => void) | undefined; onOpenExternal(): void; onCopy(): void; onReveal(path: string): void;
}) {
  const words = BROWSER_LOAD.errors[error.kind];
  const copy = BROWSER_LOAD.copy;
  const filePath = error.kind === 'notFound' ? pathOfFileUrl(error.url) : null;
  // ticket 2008: only a refused page on this Mac: a server that can be started. Try again stays first.
  const ask = error.kind === 'refused' && addressTag(error.url) === 'local' ? onAskStart : undefined;
  const retry = error.kind !== 'blocked' && error.kind !== 'unsupported';
  return (
    <div data-testid="browser-error" data-error-kind={error.kind} className="absolute inset-0 overflow-auto bg-background">
      <div className="mx-auto flex max-w-browser-start flex-col items-center gap-3 px-4 py-6">
        <EmptyState icon={WarnIcon} tone="error" title={words.title} description={words.reason(subjectOf(error.url, error.kind))}
          action={(
            <div className="flex flex-wrap items-center justify-center gap-2">
              {retry ? <Button variant="primary" size="sm" onClick={onRetry}><RetryIcon />{copy.retry}</Button> : null}
              {ask ? <Button size="sm" variant="secondary" onClick={ask}>{BROWSER_LOAD.ask.button}</Button> : null}
              {isWebUrl(error.url) ? <Button size="sm" variant="secondary" onClick={onOpenExternal}><ExternalLink />{copy.openDefault}</Button> : null}
              <Button size="sm" variant="secondary" onClick={onCopy}>{copy.copyUrl}</Button>
              {filePath ? <Button size="sm" variant="secondary" onClick={() => onReveal(filePath)}><FolderOpen />{copy.reveal}</Button> : null}
            </div>
          )} />
        <p data-testid="browser-error-url" className="max-w-full text-xs text-muted-foreground [overflow-wrap:anywhere]">{error.url}</p>
        {error.detail ? <Tooltip bare label={copy.technical}><p className="text-xs text-muted-foreground" aria-description={copy.technical}>{error.detail}</p></Tooltip> : null}
      </div>
    </div>
  );
}
