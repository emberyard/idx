import { BROWSER, BROWSER_LOAD, PANEL_EMPTY, recentUrl, resolveSearchTemplate, searchQueryOf } from '#config';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';
import { useHostUi } from '../host/hostSession';
import { usePrefs } from '../theme/prefs';
import { Clock, FileText, Globe, Server } from 'lucide-react';
import { preload, type DevServer } from '../host/preload';
import { useState } from 'react';
import { StopConfirm, useStopConfirm } from '../ui/StopConfirm';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { Tooltip } from '../ui/Tooltip';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { pathOfFileUrl } from './addressInfo';
import { hostPort } from './devServer';
import { WarnIcon } from '../ui/icons';

/** ticket 527: the project's own index.html (its top-level one), found from the folder's first level; null while unknown or absent. */
function useProjectIndex(projectId: string): string | null {
  const client = useClient();
  const root = useIdx((s) => s.projects[projectId]?.path ?? '');
  const tree = useAsync(() => (root ? client.call('files.tree', { root }) : Promise.resolve([])), [root]);
  const hit = tree.status === 'ready' ? tree.data?.find((n) => n.kind === 'file' && n.name.toLowerCase() === 'index.html') : undefined;
  return hit && root ? `${root.replace(/\/$/, '')}/${hit.name}` : null;
}

/**
 * ticket 735: one running dev server: open it, see which chat started it (and a "Left running" flag once that chat has
 * ended), and Stop it (asked first; main stops that exact process tree by pid, never by name).
 */
function DevServerRow({ projectId, server: s, rowCls, onOpen, remote }: { projectId: string; server: DevServer; rowCls: string; onOpen: (url: string) => void; remote?: boolean }) {
  const copy = BROWSER_LOAD.start;
  const chat = useIdx((st) => (s.chatId ? st.sessions[s.chatId] : undefined));
  const confirm = useStopConfirm<HTMLButtonElement>();
  const [failed, setFailed] = useState(false);
  const hp = hostPort(s.url);
  const startedBy = s.chatId ? (chat ? copy.startedBy(chat.title) : copy.startedByGone) : null;
  const stop = async (): Promise<void> => {
    confirm.close();
    const r = await preload().browser.stopDevServer(projectId, s.pid);
    setFailed(!r.ok);
  };
  return (
    <div data-dev-server={s.port} data-leaked={s.leaked ? 'true' : undefined} className="flex flex-col gap-0.5">
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => onOpen(s.url)} className={`${rowCls} min-w-0 flex-1`}>
          <Server aria-hidden className="size-icon shrink-0 text-foreground" />
          <span className="min-w-0 flex-1 truncate type-code">{hp}</span>
          <span className="shrink-0 text-xs text-muted-foreground">{s.process} · {s.pid}</span>
        </button>
        {remote ? null : <Button ref={confirm.trigger} size="xs" variant="quiet" aria-label={copy.stopAria(hp)} data-action="stop-dev-server" onClick={confirm.ask}>{copy.stop}</Button>}
      </div>
      {startedBy || s.leaked ? (
        <p className="flex flex-wrap items-center gap-x-2 px-2 text-xs text-muted-foreground">
          {startedBy ? <span data-dev-server-chat className="min-w-0 truncate">{startedBy}</span> : null}
          {s.leaked ? <Tooltip bare label={copy.leakedHelp}><span data-dev-server-leaked aria-description={copy.leakedHelp} className="inline-flex items-center gap-1 text-muted-foreground"><WarnIcon aria-hidden className="size-icon-sm" />{copy.leaked}</span></Tooltip> : null}
        </p>
      ) : null}
      {confirm.asking ? <StopConfirm className="px-2" question={copy.stopQuestion(hp)} onConfirm={() => void stop()} onCancel={confirm.close} /> : null}
      {failed ? <p role="status" data-dev-server-error className="px-2 text-xs text-danger-text">{copy.stopFailed(hp)}</p> : null}
    </div>
  );
}

/**
 * ticket 65 start page (a new tab, instead of about:blank): the project's running dev servers one click away and its
 * recent URLs. Calm: one column, hairline rows, no chrome of its own. ticket 87: no address field of its own; the
 * toolbar's address bar (focused when this page shows, ⌘L) is the one place to type a URL or a search.
 */
export function BrowserStartPage({ projectId, servers, recent, onOpen, onClearRecent, onTypeAddress }: { projectId: string; servers: DevServer[]; recent: string[]; onOpen: (url: string) => void; onClearRecent?: () => void; /** ticket 1247 r2: the empty start page's one action puts the caret in the address bar. */ onTypeAddress?: () => void }) {
  const copy = BROWSER_LOAD.start;
  const remote = useHostUi((s) => s.remote);
  const [portText, setPortText] = useState('');
  const [portError, setPortError] = useState('');
  const index = useProjectIndex(projectId);
  const lastFile = recent.find((u) => /^file:/i.test(u)) ?? null;
  // ticket 631: main stores clean addresses; showing goes through the same rule again (no sign-in page, no query string ever on screen).
  const template = resolveSearchTemplate(usePrefs((s) => s.browserSearch));
  // ticket 638: at most `recentShown` rows on screen; the stored list keeps more (nothing is dropped by showing fewer). "Clear recent" empties it.
  const web = recent.filter((u) => !/^file:/i.test(u)).flatMap((u) => { const kept = recentUrl(u, template); return kept ? [kept] : []; }).slice(0, BROWSER.recentShown);
  const recentLabel = (u: string): string => { const q = searchQueryOf(u, template); return q !== null ? copy.recentSearch(q) : u.replace(/^https?:\/\//, ''); };
  const rowCls = 'flex min-h-menu-item items-center gap-2 rounded-md px-2 py-1 text-left text-sm transition-quick state-fill focus-visible:bg-hover';
  const mine = [
    ...(index ? [{ key: 'index', icon: FileText, name: copy.projectPage, help: copy.projectPageHelp, target: index }] : []),
    ...(lastFile && pathOfFileUrl(lastFile) !== index ? [{ key: 'last', icon: Clock, name: pathOfFileUrl(lastFile)?.split('/').filter(Boolean).at(-1) ?? lastFile, help: copy.lastFile, target: lastFile }] : []),
  ];
  return (
    // ticket 1247 r2: no fill of its own: the start page sits on the panel's surface like every other tab's body.
    <div data-testid="browser-start" className="absolute inset-0 overflow-auto">
      {mine.length === 0 && servers.length === 0 && web.length === 0 && !remote ? (
        <EmptyState variant="page" icon={Globe} title={PANEL_EMPTY.browser.title} description={PANEL_EMPTY.browser.body}
          {...(onTypeAddress ? { action: <Button size="sm" variant="secondary" data-start="type-address" onClick={onTypeAddress}>{PANEL_EMPTY.browser.action}</Button> } : {})} />
      ) : (
      <div className="mx-auto flex max-w-browser-start flex-col gap-6 px-4 py-8">
        {mine.length > 0 ? (
          <section aria-label={copy.project} className="flex flex-col gap-1">
            <h2 className="px-2 group-label text-muted-foreground">{copy.project}</h2>
            {mine.map((m) => (
              <button key={m.key} type="button" data-start={m.key} onClick={() => onOpen(m.target)} className={rowCls}>
                <m.icon aria-hidden className="size-icon shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{m.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{m.help}</span>
              </button>
            ))}
          </section>
        ) : null}
        <section aria-label="Dev servers" className="flex flex-col gap-1">
          {servers.length === 0 ? (
            <EmptyState compact centered icon={Globe} title={remote ? REMOTE_HOST.copy.previewNone : copy.noServer} description={remote || mine.length > 0 || web.length > 0 ? null : copy.hint} />
          ) : <><h2 className="px-2 group-label text-muted-foreground">{copy.running}</h2>{servers.map((s) => (
            <DevServerRow key={s.port} projectId={projectId} server={s} rowCls={rowCls} onOpen={onOpen} remote={remote} />
          ))}</>}
          {remote ? (
            <form className="flex items-center gap-2 px-2" onSubmit={(e) => {
              e.preventDefault();
              const port = Number(portText);
              if (!Number.isInteger(port) || port < 1 || port > 65535) { setPortError(REMOTE_HOST.copy.previewRefused); return; }
              void preload().hosts?.preview(port).then((r) => { setPortError(''); onOpen(r.url); }).catch(() => setPortError(REMOTE_HOST.copy.previewDown));
            }}>
              <input data-testid="open-port" value={portText} onChange={(e) => setPortText(e.target.value)} inputMode="numeric" aria-label={REMOTE_HOST.copy.openPort} className="h-control-sm w-24 rounded-md border border-field-border bg-transparent px-2 text-sm text-foreground" />
              <Button type="submit" size="sm" variant="primary">{REMOTE_HOST.copy.openPort}</Button>
              {portError ? <span role="alert" className="text-xs text-danger-text">{portError}</span> : null}
            </form>
          ) : null}
        </section>
        {web.length > 0 ? (
          <section aria-label="Recent" className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2 px-2">
              <h2 className="group-label text-muted-foreground">{copy.recent}</h2>
              {onClearRecent ? (
                <button type="button" data-action="clear-recent" onClick={onClearRecent}
                  className="inline-flex h-control-xs items-center rounded-sm px-1 text-xs text-muted-foreground transition-quick hover:text-foreground focus-ring">{copy.clearRecent}</button>
              ) : null}
            </div>
            {web.map((u) => (
              <button key={u} type="button" onClick={() => onOpen(u)} className={rowCls}>
                {/^https?:\/\/(localhost|127\.0\.0\.1)/.test(u) ? <Clock aria-hidden className="size-icon shrink-0 text-muted-foreground" /> : <Globe aria-hidden className="size-icon shrink-0 text-muted-foreground" />}
                <span className="min-w-0 flex-1 truncate">{recentLabel(u)}</span>
              </button>
            ))}
          </section>
        ) : null}
      </div>
      )}
    </div>
  );
}
