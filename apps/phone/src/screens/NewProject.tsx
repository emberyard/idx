import { useEffect, useState } from 'react';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { PhoneFolder, Project } from '@idx/protocol/schemas';
import { go, useConn } from '../app';
import { onProject, usePhone } from '../store';
import { RpcNote } from '../parts/RpcNote';
import { Header, ago } from '../parts/ui';
import { Icon } from '../parts/icons';
import { Skeleton } from './Home';

const A = PHONE_REMOTE.app;
const F = PHONE_WEB.copy.folders;

/** IDX-922: only well-formed folder entries; an odd answer reads as "could not read", never a blank screen. */
export function foldersFrom(got: unknown): PhoneFolder[] | null {
  if (!Array.isArray(got)) return null;
  return got.filter((f): f is PhoneFolder => !!f && typeof f === 'object' && typeof (f as PhoneFolder).path === 'string' && typeof (f as PhoneFolder).name === 'string')
    .map((f) => ({ ...f, parent: typeof f.parent === 'string' ? f.parent : '' }));
}

/** New project: a folder next to the ones you already use (the host offers the list), or a new sandbox. */
export function NewProject() {
  const conn = useConn();
  const online = usePhone((s) => s.conn === 'online');
  const [folders, setFolders] = useState<PhoneFolder[] | null>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!online) return;
    setFailed(false);
    void conn.call('phone.folders', {}).then((got) => { const ok = foldersFrom(got); if (ok) setFolders(ok); else setFailed(true); }, () => setFailed(true));
  }, [conn, online]);

  const run = async (make: () => Promise<Project>) => {
    setBusy(true);
    setError(null);
    try {
      const p = await make();
      onProject(p);
      go({ name: 'project', id: p.id }, true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const q = query.trim().toLowerCase();
  const shown = (folders ?? []).filter((f) => !q || f.name.toLowerCase().includes(q) || f.parent.toLowerCase().includes(q));

  return (
    <main className="screen screen-edge">
      <Header back title={A.newProject} />
      <section className="section">
        <button type="button" className="row row-action" data-testid="new-sandbox" disabled={busy || !online} onClick={() => void run(() => conn.call('project.createSandbox', {}))}>
          <span className="row-main"><span className="row-title">{A.sandbox}</span><span className="row-sub">{A.sandboxHelp}</span></span>
          <Icon name="chevron" className="chev" />
        </button>
      </section>
      <section className="section">
        <div className="section-head"><h2>{A.fromFolder}</h2></div>
        <div className="search" role="search">
          <input className="field" type="search" aria-label={A.searchFolders} placeholder={A.searchFolders} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.preventDefault(); setQuery(''); } }} />
          {query ? <button type="button" className="btn btn-quiet search-clear" data-testid="folder-clear" onClick={() => setQuery('')}>{PHONE_WEB.copy.search.clear}</button> : null}
        </div>
        {error ? <RpcNote raw={error} testID="project-error" /> : null}
        {failed ? <p className="error-text" role="alert" data-testid="folders-failed">{F.failed}</p>
          : folders === null ? (online ? <Skeleton label={F.loading} /> : <p className="empty">{F.offline}</p>) : null}
        {folders && shown.length === 0 ? <p className="empty">{q ? PHONE_WEB.copy.search.none : A.noFolders}</p> : null}
        {shown.length === 0 ? null : <ul className="list" data-testid="folders">
          {shown.map((f) => (
            <li key={f.path}>
              <button type="button" className="row row-action" disabled={busy || !online} onClick={() => void run(() => conn.call('project.create', { path: f.path }))}>
                <span className="row-main">
                  <span className="row-title">{f.name}</span>
                  <span className="row-sub">{f.parent}{f.git ? ` · ${A.gitFolder}` : ''} · {ago(f.modifiedAt)}</span>
                </span>
                <span className="add-word" aria-hidden>{A.addProject}</span>
              </button>
            </li>
          ))}
        </ul>}
      </section>
    </main>
  );
}
