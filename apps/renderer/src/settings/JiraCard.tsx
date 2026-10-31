import { JIRA_LINKS } from '@idx/protocol/config-jira';
import type { JiraStatus } from '@idx/protocol/schemas';
import { useEffect, useState } from 'react';
import { useClient } from '../store/context';
import { useLab } from '../store/labs';
import { Button, Input } from '../ui';
import { Card, Row } from './parts';

/**
 * ticket 726 (Labs `integrations.jira-pr`): Settings ▸ Connections ▸ Jira. Site, email and an API token; the token goes to the host's sealed secret store
 * and never comes back (only a masked hint). Two lines say where each credential lives. Words: `JIRA_LINKS.copy`.
 */
export function JiraCard() {
  const client = useClient();
  const lab = useLab(JIRA_LINKS.labId);
  const [status, setStatus] = useState<JiraStatus | null>(null);
  const [site, setSite] = useState('');
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const c = JIRA_LINKS.copy;

  useEffect(() => {
    let alive = true;
    client.call('jira.status', {}).then((r) => {
      if (!alive) return;
      setStatus(r);
      setSite(r.site ?? '');
      setEmail(r.email ?? '');
    }, () => undefined);
    return () => { alive = false; };
  }, [client]);

  const run = async (f: () => Promise<JiraStatus>, after?: () => void): Promise<void> => {
    setBusy(true);
    setError(null);
    try { setStatus(await f()); after?.(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const configured = status?.configured === true;
  const canSave = site.trim() !== '' && email.trim() !== '' && (token.trim() !== '' || configured);
  return (
    <section aria-label={c.cardTitle} data-jira-card className="flex flex-col gap-2">
      <h2 className="section-title">{c.cardTitle}</h2>
      <p className="text-sm text-muted-foreground">{c.cardIntro}</p>
      <Card>
        <Row label={c.site}>
          <Input aria-label={c.site} placeholder={c.sitePlaceholder} value={site} autoComplete="off" spellCheck={false} onChange={(e) => setSite(e.target.value)} className="w-72 max-w-full" />
        </Row>
        <Row label={c.email}>
          <Input aria-label={c.email} type="email" value={email} autoComplete="off" spellCheck={false} onChange={(e) => setEmail(e.target.value)} className="w-72 max-w-full" />
        </Row>
        <Row label={c.token} description={configured && status?.tokenHint ? `${status.tokenHint}. ${c.tokenHelp}` : c.tokenHelp}>
          <Input aria-label={c.token} type="password" placeholder={configured ? status?.tokenHint ?? c.tokenPlaceholder : c.tokenPlaceholder} value={token} autoComplete="off" spellCheck={false}
            onChange={(e) => setToken(e.target.value)} className="w-72 max-w-full" />
        </Row>
        <Row label={configured && status?.site && status.email ? c.connected(status.site, status.email) : c.notConnected} compact>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="primary" disabled={busy || !canSave} onClick={() => { void run(() => client.call('jira.save', { site, email, ...(token.trim() !== '' ? { token } : {}) }), () => setToken('')); }}>{busy ? c.saving : c.save}</Button>
            {configured ? <Button size="sm" variant="outline" disabled={busy} onClick={() => { void run(() => client.call('jira.clear', {}), () => { setSite(''); setEmail(''); setToken(''); }); }}>{c.remove}</Button> : null}
          </div>
        </Row>
      </Card>
      {lab.state === 'off' ? <p data-jira-off className="text-xs text-muted-foreground">{c.switchOff}</p> : null}
      {error ? <p role="alert" data-jira-error className="text-xs text-error-foreground">{error}</p> : null}
      <ul aria-label="Where credentials live" data-jira-where className="flex flex-col gap-1 text-xs text-muted-foreground">
        {c.whereLines.map((l) => <li key={l}>{l}</li>)}
      </ul>
    </section>
  );
}
