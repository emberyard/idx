import { useEffect, useState } from 'react';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { PhoneFolder, Project } from '@idx/protocol/schemas';
import { go, useConn } from '../app';
import { onProject, usePhone } from '../store';
import { Header, ago } from '../parts/ui';

const A = PHONE_REMOTE.app;

/** New project: a folder next to the ones you already use (the host offers the list), or a new sandbox. */
export function NewProject() {
  const conn = useConn();
  const online = usePhone((s) => s.conn === 'online');
  const [folders, setFolders] = useState<PhoneFolder[] | null>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!online) return;
    void conn.call('phone.folders', {}).then(setFolders, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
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
    <main className="screen">
      <Header back title={A.newProject} />
      <section className="section">
        <button type="button" className="row row-action" data-testid="new-sandbox" disabled={busy} onClick={() => void run(() => conn.call('project.createSandbox', {}))}>
          <span className="row-main"><span className="row-title">{A.sandbox}</span><span className="row-sub">{A.sandboxHelp}</span></span>
          <span className="chev" aria-hidden>›</span>
        </button>
      </section>
      <section className="section">
        <div className="section-head"><h2>{A.fromFolder}</h2></div>
        <input className="field" type="search" aria-label={A.searchFolders} placeholder={A.searchFolders} value={query} onChange={(e) => setQuery(e.target.value)} />
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        {folders && shown.length === 0 ? <p className="empty">{A.noFolders}</p> : null}
        <ul className="list" data-testid="folders">
          {shown.map((f) => (
            <li key={f.path}>
              <button type="button" className="row row-action" disabled={busy} onClick={() => void run(() => conn.call('project.create', { path: f.path }))}>
                <span className="row-main">
                  <span className="row-title">{f.name}</span>
                  <span className="row-sub">{f.parent}{f.git ? ` · ${A.gitFolder}` : ''} · {ago(f.modifiedAt)}</span>
                </span>
                <span className="btn btn-small" aria-hidden>{A.addProject}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
