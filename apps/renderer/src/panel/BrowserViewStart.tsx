import { Clock, Globe, Server } from 'lucide-react';
import type { DevServer } from '../host/preload';
import { hostPort } from './devServer';

/**
 * ticket 65 start page (a new tab, instead of about:blank): the project's running dev servers one click away and its
 * recent URLs. Calm: one column, hairline rows, no chrome of its own. ticket 87: no address field of its own; the
 * toolbar's address bar (focused when this page shows, ⌘L) is the one place to type a URL or a search.
 */
export function BrowserStartPage({ servers, recent, onOpen }: { servers: DevServer[]; recent: string[]; onOpen: (url: string) => void }) {
  return (
    <div data-testid="browser-start" className="absolute inset-0 overflow-auto bg-background">
      <div className="mx-auto flex max-w-browser-start flex-col gap-6 px-4 py-8">
        <section aria-label="Dev servers" className="flex flex-col gap-1">
          <h2 className="px-2 text-xs font-medium text-subtle-foreground">Running in this project</h2>
          {servers.length === 0 ? (
            <p className="px-2 text-sm text-muted-foreground">No dev server is running in this project. Start one in a terminal or a chat and it shows up here.</p>
          ) : servers.map((s) => (
            <button key={s.port} type="button" onClick={() => onOpen(s.url)}
              className="flex min-h-menu-item items-center gap-2 rounded-md px-2 py-1 text-left text-sm transition-quick hover:bg-hover focus-visible:bg-hover">
              <Server aria-hidden className="size-icon shrink-0 text-success-foreground" />
              <span className="min-w-0 flex-1 truncate font-mono text-xs">{hostPort(s.url)}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{s.process} · {s.pid}</span>
            </button>
          ))}
        </section>
        {recent.length > 0 ? (
          <section aria-label="Recent" className="flex flex-col gap-1">
            <h2 className="px-2 text-xs font-medium text-subtle-foreground">Recent</h2>
            {recent.map((u) => (
              <button key={u} type="button" onClick={() => onOpen(u)}
                className="flex min-h-menu-item items-center gap-2 rounded-md px-2 py-1 text-left text-sm transition-quick hover:bg-hover focus-visible:bg-hover">
                {/^https?:\/\/(localhost|127\.0\.0\.1)/.test(u) ? <Clock aria-hidden className="size-icon shrink-0 text-muted-foreground" /> : <Globe aria-hidden className="size-icon shrink-0 text-muted-foreground" />}
                <span className="min-w-0 flex-1 truncate">{u.replace(/^https?:\/\//, '')}</span>
              </button>
            ))}
          </section>
        ) : null}
      </div>
    </div>
  );
}
