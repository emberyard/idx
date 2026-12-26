import { errorMessage } from '../lib/useAsync';
import { JIRA_LINKS } from '@idx/protocol/config-jira';
import type { JiraStatus } from '@idx/protocol/schemas';
import { useEffect, useRef, useState } from 'react';
import { useClient } from '../store/context';
import { useLab } from '../store/labs';
import { Button, Dialog, DialogFooter, Fold, InlineCode, Input, Card as KitCard } from '../ui';
import { useSectionWanted } from './reveal';
import { Section, SettingRow } from './row';
import { useCatchUp } from '../store/resync';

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
  const [confirm, setConfirm] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const dirty = useRef({ site: false, email: false });
  const c = JIRA_LINKS.copy;

  useEffect(() => {
    let alive = true;
    client.call('jira.status', {}).then((r) => {
      if (!alive) return;
      setStatus(r);
      if (!dirty.current.site) setSite(r.site ?? '');
      if (!dirty.current.email) setEmail(r.email ?? '');
    }, () => undefined);
    return () => { alive = false; };
  }, [client]);
  useCatchUp('jira-settings', async () => { setStatus(await client.call('jira.status', {})); });

  const run = async (f: () => Promise<JiraStatus>, after?: () => void): Promise<void> => {
    setBusy(true);
    setError(null);
    try { setStatus(await f()); after?.(); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  const configured = status?.configured === true;
  const canSave = site.trim() !== '' && email.trim() !== '' && (token.trim() !== '' || configured);
  // ticket 1327: the form is one closed row that says the state; it opens in place, and a search result or link that names Jira opens it.
  const wanted = useSectionWanted('Jira');
  const [open, setOpen] = useState(false);
  useEffect(() => { if (wanted) setOpen(true); }, [wanted]);
  const state = configured && status?.site && status.email ? c.connected(status.site, status.email) : c.notConnected.replace(/\.$/, '');
  return (
    <div data-jira-card className="flex flex-col gap-2">
      <Section name="Jira" title={c.cardTitle} heading={false}>
        <div className="px-3 py-1">
          <Fold memory={{ value: open, set: setOpen }} headerClassName="min-h-10 gap-2" data-testid="jira-fold"
            label={<><span className="shrink-0 text-foreground">{c.cardTitle}</span><span className="min-w-0 truncate">{state}</span></>}>
            <p className="pb-2 pl-6 type-meta text-muted-foreground">{c.cardIntro}</p>
          </Fold>
        </div>
        {open ? (
          <>
            <SettingRow label={c.site}>
              <Input aria-label={c.site} placeholder={c.sitePlaceholder} value={site} autoComplete="off" spellCheck={false} onChange={(e) => { dirty.current.site = true; setSite(e.target.value); }} className="w-72 max-w-full" />
            </SettingRow>
            <SettingRow label={c.email}>
              <Input aria-label={c.email} type="email" placeholder={c.emailPlaceholder} value={email} autoComplete="off" spellCheck={false} onChange={(e) => { dirty.current.email = true; setEmail(e.target.value); }} className="w-72 max-w-full" />
            </SettingRow>
            <SettingRow label={c.token} legacyHelp={configured && status?.tokenHint ? `${status.tokenHint}. ${c.tokenHelp}` : c.tokenHelp}>
              <Input aria-label={c.token} type="password" placeholder={configured ? status?.tokenHint ?? c.tokenPlaceholder : c.tokenPlaceholder} value={token} autoComplete="off" spellCheck={false}
                onChange={(e) => setToken(e.target.value)} className="w-72 max-w-full" />
            </SettingRow>
            <SettingRow label={configured && status?.site && status.email ? c.connected(status.site, status.email) : c.notConnected}>
              <Button size="sm" variant="primary" disabled={busy || !canSave} onClick={() => { void run(() => client.call('jira.save', { site, email, ...(token.trim() !== '' ? { token } : {}) }), () => setToken('')); }}>{busy ? c.saving : c.save}</Button>
            </SettingRow>
            {configured ? (
              <SettingRow label={c.remove}>
                <Button size="sm" variant="secondary" disabled={busy} className="text-danger-text" onClick={() => setConfirm(true)}>{c.remove}</Button>
              </SettingRow>
            ) : null}
          </>
        ) : null}
      </Section>
      <Dialog open={confirm} onOpenChange={setConfirm} title={c.remove} severity="danger" initialFocusRef={cancel}>
        <div className="flex flex-col gap-3 p-4 type-ui">{status?.site && status.email ? c.connected(status.site, status.email) : c.notConnected}</div>
        <DialogFooter>
          <Button ref={cancel} variant="secondary" onClick={() => setConfirm(false)}>Cancel</Button>
          <Button variant="danger" data-testid="danger-confirm" onClick={() => { setConfirm(false); void run(() => client.call('jira.clear', {}), () => { setSite(''); setEmail(''); setToken(''); }); }}>{c.remove}</Button>
        </DialogFooter>
      </Dialog>
      {open && lab.state === 'off' ? <p data-jira-off className="text-xs text-muted-foreground">{c.switchOff}</p> : null}
      {error ? <p role="alert" data-jira-error className="text-xs text-error-foreground">{error}</p> : null}
      {open ? <Fold id="jira-where" label="Details"><KitCard padded={false} data-jira-where><ul aria-label="Where credentials live" className="flex flex-col gap-1.5 px-4 py-3 type-meta text-muted-foreground">
        {c.whereLines.map((l) => <li key={l}><InlineCode text={l} /></li>)}
      </ul></KitCard></Fold> : null}
    </div>
  );
}
