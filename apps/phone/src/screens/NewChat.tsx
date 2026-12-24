import { useEffect, useMemo, useRef, useState } from 'react';
import { bindOutbox, sendQueue } from '../outbox';
import { AGENT_CHOICE_LABEL, GLOSSARY, PHONE_REMOTE, permissionModeDescription, phoneStartMode, type PhoneKind, type PhoneMode } from '@idx/protocol/config';
import { accountFor as coreAccountFor, bypassAskNeeded, bypassFlag, firstSend, firstSendKey, phoneTooLong, rememberBypass, rpcReason, type FirstSendMade } from '@idx/phone-core';
import { BrandIcon } from '../parts/ui';
import type { Profile, Session } from '@idx/protocol/schemas';
import { go, loadSafety, useConn } from '../app';
import { upsertSession, usePhone } from '../store';
import { BypassOnce, BypassSheet, Header, ModeMark, bypassNoticeDismissed, dismissBypassNotice } from '../parts/ui';
import { useV2 } from '../v2';
import { NewChatSheet } from './NewChatSheet';
import { useListsKnown } from './Home';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { takeShareDraft } from '../share';
import { Button, Chip, EmptyState, Notice, Textarea } from '../kit';

const A = PHONE_REMOTE.app;
const KINDS = new Set<string>(PHONE_REMOTE.kinds);

/** The account a phone starts a chat with: the CLI's first account that is not billed per token (else its first). */
export function accountFor(profiles: readonly Profile[], kind: PhoneKind): Profile | undefined {
  // IDX-1529: the one rule in phone-core (ticket 1384: never an account whose agent is missing or switched off on the Mac).
  return coreAccountFor(profiles, kind);
}

/** The CLIs this Mac has an account for, in the desktop's order, that a phone may start. */
export function agentsOf(profiles: readonly Profile[]): PhoneKind[] {
  return PHONE_REMOTE.kinds.filter((k) => KINDS.has(k) && accountFor(profiles, k) !== undefined);
}

/** IDX-746 P7: with Labs ▸ Phone: new screens On, New chat is the one-sheet version (project, CLI, model, mode, templates); Off keeps this screen. */
export function NewChat({ projectId }: { projectId: string }) {
  // Until the Mac says which screens it has, the one-sheet version (it says honestly what is not known yet).
  const on = useV2((s) => s.on || !s.checked);
  return on ? <NewChatSheet projectId={projectId} /> : <NewChatV1 projectId={projectId} />;
}

/** New chat in a project: agent, mode (Bypass after its confirmation, IDX-679) and the first message; nothing is made until Start. */
function NewChatV1({ projectId }: { projectId: string }) {
  const conn = useConn();
  const known = useListsKnown();
  const project = usePhone((s) => s.projects.find((p) => p.id === projectId));
  const profiles = usePhone((s) => s.profiles);
  const agents = useMemo(() => agentsOf(profiles), [profiles]);
  const [kind, setKind] = useState<PhoneKind | null>(null);
  const safety = usePhone((s) => s.safety);
  const [mode, setMode] = useState<PhoneMode>(PHONE_REMOTE.defaultMode);
  const [confirming, setConfirming] = useState(() => new URLSearchParams(window.location.search).get('preview') === 'bypass');
  const [noticeOff, setNoticeOff] = useState(() => bypassNoticeDismissed(projectId));
  useEffect(() => { setNoticeOff(bypassNoticeDismissed(projectId)); }, [projectId]);
  const [confirmed, setConfirmed] = useState(false);
  const touched = useRef(false);
  // The same project defaults as the desktop (Trust level, Always use Bypass, the Settings default) until the person picks.
  useEffect(() => { void loadSafety(conn); }, [conn]);
  useEffect(() => { if (!touched.current) setMode(phoneStartMode(safety, projectId, PHONE_REMOTE.modes) as PhoneMode); }, [safety, projectId]);
  const pick = (m: PhoneMode) => {
    touched.current = true;
    if (m === 'bypass' && bypassAskNeeded(safety, projectId) && !confirmed) { setConfirming(true); return; }
    setMode(m);
  };
  const [text, setText] = useState(takeShareDraft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const agent = kind ?? agents[0] ?? null;

  // A first send that failed keeps the chat it made; the next tap sends into it (never a second chat).
  const made = useRef<FirstSendMade<Session> | null>(null);
  const start = async () => {
    if (!agent || !text.trim()) return;
    if (!projectId) { setError(PHONE_WEB.copy.newChatEmpty.pickProject); return; }
    // IDX-1529: as in the New chat sheet: too long for the phone is said before a chat is made.
    const tooLong = phoneTooLong(text.trim());
    if (tooLong) { setError(tooLong); return; }
    const account = accountFor(profiles, agent);
    setBusy(true);
    setError(null);
    try {
      const session = await firstSend({
        made: made.current, key: firstSendKey([projectId, agent, account?.id, mode]),
        create: () => conn.call('session.create', { projectId, kind: agent, permissionMode: mode, ...bypassFlag(mode), ...(account ? { profileId: account.id } : {}) }),
        onMade: (m) => { made.current = m; upsertSession(m.session); },
        // Ticket 1920: the queue takes it (one id for every try); the chat shows it from there.
        send: async (s) => { bindOutbox(conn); const r = sendQueue.add(s.id, { text: text.trim() }); if (!r.ok) throw new Error(r.message); },
      });
      made.current = null;
      go({ name: 'chat', id: session.id }, true);
    } catch (e) {
      setError(rpcReason(e instanceof Error ? e.message : String(e)).text);
      setBusy(false);
    }
  };

  return (
    <main className="screen screen-form">
      <Header back title={GLOSSARY.newChat} subtitle={project?.name} />
      <form className="form" onSubmit={(e) => { e.preventDefault(); void start(); }}>
        <Textarea prompt aria-label={A.firstMessagePlaceholder} placeholder={A.firstMessagePlaceholder} value={text} data-testid="first-message"
          onChange={(e) => setText(e.target.value)} autoFocus />
        {agents.length === 0 ? (known ? <EmptyState>{A.noAgents}</EmptyState> : <EmptyState>{PHONE_WEB.copy.newChatEmpty.unknownYet}</EmptyState>) : (
          <fieldset className="pick pick-row-chips">
            <legend>{A.agent}</legend>
            {agents.map((k) => (
              <Chip key={k} variant="filter" big aria-pressed={agent === k} onClick={() => setKind(k)}><BrandIcon id={k} />{AGENT_CHOICE_LABEL[k]}</Chip>
            ))}
          </fieldset>
        )}
        <fieldset className="pick pick-row-chips">
          <legend>{A.mode}</legend>
          {PHONE_REMOTE.modes.map((m) => (
            <Chip key={m} variant="filter" big aria-pressed={mode === m} onClick={() => pick(m)} data-testid={`mode-${m}`}>
              <ModeMark mode={m} />
            </Chip>
          ))}
          <Notice as="small" className="pick-note">{permissionModeDescription(mode, 'claude', safety.bypassHeld)}</Notice>
          {mode === 'bypass' && !noticeOff ? <BypassOnce held={safety.bypassHeld} onDismiss={() => { dismissBypassNotice(projectId); setNoticeOff(true); }} /> : null}
        </fieldset>
        {error ? <p className="error-text" role="alert">{error}</p> : null}
      </form>
      <div className="dock">
        <Button variant="primary" size="big" wide data-testid="start-chat" disabled={busy || !agent || !text.trim()} onClick={() => void start()}>{busy ? A.starting : A.start}</Button>
      </div>
      {confirming ? <BypassSheet onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); rememberBypass(projectId); setConfirmed(true); setMode('bypass'); }} /> : null}
    </main>
  );
}
