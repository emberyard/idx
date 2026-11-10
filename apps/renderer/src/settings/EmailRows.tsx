import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { EMAIL, emailSender, type EmailPurpose } from '@idx/protocol/config-email';
import type { HostSettings } from '@idx/protocol/schemas';
import { useEffect, useState } from 'react';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Button, Input, Switch, toast } from '../ui';
import { Advanced, Card, Row } from './parts';

const C = BYPASS_HELD.copy;
const S = EMAIL.copy.settings;
/** ticket 933: the senders the app itself uses (release notes are sent by the release tooling, with the same defaults). */
const SHOWN_SENDERS: readonly EmailPurpose[] = ['alerts', 'activity'];
/** One switch per kind of event email (all on by default). */
const EVENT_SWITCHES = [['emailChatFinished', 'chatFinished'], ['emailChatFailed', 'chatFailed'], ['emailUsageLimit', 'usageLimit'], ['emailRelease', 'release']] as const;

/**
 * ticket 916 / ticket 933 / ticket 957: where Bypass and the other events email: the address, the four event switches, and (folded) the domain, the senders, the
 * quote switch and the key file. ticket 1165 (L0): split from BypassHeldList; it now belongs to Notifications ▸ Email.
 */
export function EmailRows() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), [client]);
  const save = (patch: Partial<HostSettings>) => {
    void client.call('settings.set', patch).then(settings.retry, (e: unknown) => toast({ title: "Setting wasn't saved", description: e instanceof Error ? e.message : String(e), tone: 'error' }));
  };
  return (
    <Card>
        <EmailRow label={C.emailLabel} help={C.emailHelp} placeholder={C.emailPlaceholder} type="email" stored={settings.data?.bypassNoticeEmail ?? ''} onSave={(v) => save({ bypassNoticeEmail: v })} testId="bypass-email" />
        <Advanced id="bypass-email-advanced">
          {EVENT_SWITCHES.map(([key, id]) => (
            <Row key={key} label={S.switches[id].label} description={S.switches[id].help}>
              <Switch data-testid={`email-${id}`} checked={settings.data?.[key] ?? true} onChange={(e) => save({ [key]: e.target.checked })} aria-label={S.switches[id].label} />
            </Row>
          ))}
          <EmailRow label={S.domainLabel} help={S.domainHelp} placeholder={S.domainPlaceholder} type="text" stored={settings.data?.emailDomain ?? ''} onSave={(v) => save({ emailDomain: v })} testId="email-domain" />
          {SHOWN_SENDERS.map((p) => (
            <SenderRow key={p} purpose={p} settings={settings.data ?? undefined} onSave={(v) => save({ emailSenders: { ...settings.data?.emailSenders, [p]: v === '' ? undefined : v } })} />
          ))}
          <Row label={S.saidLabel} description={S.saidHelp}>
            <Switch data-testid="email-include-said" checked={settings.data?.emailIncludeSaid ?? true} onChange={(e) => save({ emailIncludeSaid: e.target.checked })} aria-label={S.saidLabel} />
          </Row>
          <EmailRow label={C.emailKeyFileLabel} help={C.emailKeyFileHelp} placeholder="~/.config/keys.env" type="text" stored={settings.data?.bypassNoticeKeyFile ?? ''} onSave={(v) => save({ bypassNoticeKeyFile: v })} testId="bypass-key-file" />
        </Advanced>
      </Card>
  );
}

/** One text setting with an explicit Save (typing never saves half an address); Enter saves too. */
function EmailRow({ label, help, placeholder, type, stored, onSave, testId }: { label: string; help: string; placeholder: string; type: 'email' | 'text'; stored: string; onSave: (v: string) => void; testId: string }) {
  const [draft, setDraft] = useState(stored);
  useEffect(() => { setDraft(stored); }, [stored]);
  const dirty = draft.trim() !== stored;
  return (
    <Row label={label} description={help}>
      <form className="flex w-full max-w-sm items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (dirty) onSave(draft.trim()); }}>
        <Input aria-label={label} data-testid={testId} type={type} value={draft} placeholder={placeholder} spellCheck={false} autoComplete="off" onChange={(e) => setDraft(e.target.value)} />
        {dirty ? <Button type="submit" size="sm" variant="outline">{C.emailSave}</Button> : null}
      </form>
    </Row>
  );
}

/** ticket 933: one purpose's sender: the default for the domain (shown greyed), the person's own (saved on Save), Reset back to the default. */
function SenderRow({ purpose, settings, onSave }: { purpose: EmailPurpose; settings: HostSettings | undefined; onSave: (v: string) => void }) {
  const own = settings?.emailSenders?.[purpose] ?? '';
  const fallback = emailSender(purpose, { domain: (settings?.emailDomain ?? '').trim() || (settings?.bypassNoticeEmailFrom ?? '') });
  const [draft, setDraft] = useState(own);
  useEffect(() => { setDraft(own); }, [own]);
  const dirty = draft.trim() !== own;
  return (
    <Row label={S.senderLabel[purpose]} description={S.senderHelp[purpose]}>
      <form className="flex w-full max-w-sm items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (dirty) onSave(draft.trim()); }}>
        <Input aria-label={S.senderLabel[purpose]} data-testid={`email-sender-${purpose}`} type="text" value={draft} placeholder={fallback} spellCheck={false} autoComplete="off" onChange={(e) => setDraft(e.target.value)} />
        {dirty ? <Button type="submit" size="sm" variant="outline">{C.emailSave}</Button>
          : own !== '' ? <Button type="button" size="sm" variant="ghost-muted" data-action={`reset-sender-${purpose}`} onClick={() => onSave('')}>{S.reset}</Button> : null}
      </form>
    </Row>
  );
}
