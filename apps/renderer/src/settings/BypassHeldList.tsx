import { BYPASS_HELD, heldKeyLabel, type SettableHeld } from '@idx/protocol/config-bypass';
import { EMAIL, emailSender, type EmailPurpose } from '@idx/protocol/config-email';
import type { HostSettings } from '@idx/protocol/schemas';
import { useEffect, useState } from 'react';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { Button, Input, Segmented, Switch, toast } from '../ui';
import { Advanced, Card, Row } from './parts';

const C = BYPASS_HELD.copy;
const S = EMAIL.copy.settings;
/** ticket 933: the senders the app itself uses (release notes are sent by the release tooling, with the same defaults). */
const SHOWN_SENDERS: readonly EmailPurpose[] = ['alerts', 'activity'];
/** One switch per kind of event email (all on by default). */
const EVENT_SWITCHES = [['emailChatFinished', 'chatFinished'], ['emailChatFailed', 'chatFailed'], ['emailUsageLimit', 'usageLimit'], ['emailRelease', 'release']] as const;
type Choice = 'notify' | 'hold';

/**
 * ticket 916 (was ticket 739's held list): Settings ▸ Trust & permissions ▸ Bypass. Bypass never stops to ask: each risky kind runs and
 * the person is told (a chat line, a phone alert, an email when an address is set). Per kind: Tell me (default) or Hold and ask, with
 * Reset per row and Reset all. Below: the email address (and, folded, the sender and the key file), what runs without a notice, and
 * the kinds he told Bypass to stop asking for per project (only kinds set to Hold and ask can get there), each with Ask again.
 */
export function BypassHeldList() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), [client]);
  const projects = useIdx((s) => s.projects);
  const [confirm, setConfirm] = useState(false);
  const held = settings.data?.approvalBypassHeld ?? BYPASS_HELD.defaultHeld;
  const learned = settings.data?.approvalBypassAllowed ?? {};
  const rows = Object.entries(learned).flatMap(([projectId, keys]) => keys.map((key) => ({ projectId, key })));
  const save = (patch: Partial<HostSettings>) => {
    void client.call('settings.set', patch).then(settings.retry, (e: unknown) => toast({ title: "Setting wasn't saved", description: e instanceof Error ? e.message : String(e), tone: 'error' }));
  };
  const choose = (k: SettableHeld, c: Choice) => save({ approvalBypassHeld: c === 'hold' ? [...held.filter((x) => x !== k), k] : held.filter((x) => x !== k) });
  const isDefault = (k: SettableHeld): boolean => held.includes(k) === BYPASS_HELD.defaultHeld.includes(k);
  const allDefault = BYPASS_HELD.rowOrder.every(isDefault);
  const drop = (projectId: string, key: string) => {
    const next: Record<string, string[]> = {};
    for (const [p, keys] of Object.entries(learned)) { const left = p === projectId ? keys.filter((k) => k !== key) : [...keys]; if (left.length > 0) next[p] = left; }
    save({ approvalBypassAllowed: next });
  };
  return (
    <div data-bypass-held-list className="flex flex-col gap-3">
      <p title={C.sectionHelp} className="truncate text-xs text-muted-foreground">{C.sectionHelp}</p>
      <Card>
        {BYPASS_HELD.rowOrder.map((k) => {
          const row = BYPASS_HELD.categories[k];
          const value: Choice = held.includes(k) ? 'hold' : 'notify';
          return (
            <div key={k} data-held-category={k} data-held-choice={value} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-b border-border px-4 py-2 last:border-b-0">
              <p className="text-sm font-medium text-foreground">{row.label}</p>
              <div className="flex items-center gap-2 justify-self-end">
                {isDefault(k) ? null : <Button size="xs" variant="ghost-muted" data-action="reset-held-row" onClick={() => choose(k, BYPASS_HELD.defaultHeld.includes(k) ? 'hold' : 'notify')}>{C.resetRow}</Button>}
                <Segmented<Choice> label={C.choiceLabel(row.label)} value={value} onValueChange={(c) => choose(k, c)}
                  options={[{ value: 'notify', label: C.notifyChoice }, { value: 'hold', label: C.holdChoice }]} />
              </div>
              <p title={row.examples} className="col-span-2 truncate text-xs text-muted-foreground">{row.examples}</p>
            </div>
          );
        })}
      </Card>
      {allDefault ? null : <div><Button size="xs" variant="outline" data-action="reset-held-all" onClick={() => save({ approvalBypassHeld: [...BYPASS_HELD.defaultHeld] })}>{C.resetAll}</Button></div>}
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
      <p title={`${C.allowedTitle}: ${BYPASS_HELD.allowedExamples}`} className="truncate text-xs text-muted-foreground"><span className="font-medium text-foreground">{C.allowedTitle}: </span>{BYPASS_HELD.allowedExamples}</p>
      {rows.length > 0 || held.length > 0 ? (
        <>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-medium text-foreground">{C.learnedTitle}</h3>
            {rows.length > 0 ? (confirm
              ? <span className="flex items-center gap-2 text-xs text-muted-foreground">{C.resetConfirm}
                  <Button size="xs" variant="outline" onClick={() => { setConfirm(false); save({ approvalBypassAllowed: {} }); }}>{C.reset}</Button>
                  <Button size="xs" variant="ghost-muted" onClick={() => setConfirm(false)}>Cancel</Button></span>
              : <Button size="xs" variant="ghost-muted" onClick={() => setConfirm(true)}>{C.reset}</Button>) : null}
          </div>
          {rows.length === 0 ? <p data-bypass-learned-empty className="rounded-xl border border-border bg-card px-4 py-2 text-xs text-muted-foreground">{C.learnedEmpty}</p> : (
            <ul className="rounded-xl border border-border bg-card">
              {rows.map(({ projectId, key }) => (
                <li key={`${projectId}|${key}`} data-bypass-learned={key} className="flex items-center gap-2 border-b border-border px-4 py-2 last:border-b-0">
                  <span className="min-w-0 flex-1 truncate text-sm" title={heldKeyLabel(key)}>{heldKeyLabel(key)}</span>
                  <span className="min-w-0 shrink truncate text-xs text-muted-foreground" title={projects[projectId]?.name ?? projectId}>{projects[projectId]?.name ?? projectId}</span>
                  <Button size="xs" variant="ghost-muted" onClick={() => drop(projectId, key)}>{C.remove}</Button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}
      <p title={`${C.terminalNote} ${C.agyNote}`} className="truncate text-xs text-muted-foreground">{C.terminalNote} {C.agyNote}</p>
    </div>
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
        <Button type="submit" size="sm" variant="outline" disabled={!dirty}>{C.emailSave}</Button>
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
