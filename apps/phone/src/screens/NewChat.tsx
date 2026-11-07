import { useEffect, useMemo, useRef, useState } from 'react';
import { AGENT_CHOICE_LABEL, GLOSSARY, PHONE_REMOTE, bypassConfirmedFor, permissionModeInfo, phoneStartMode, type PhoneKind, type PhoneMode } from '@idx/protocol/config';
import { BrandIcon } from '../parts/ui';
import type { Profile } from '@idx/protocol/schemas';
import { go, loadSafety, useConn } from '../app';
import { upsertSession, usePhone } from '../store';
import { RpcNote } from '../parts/RpcNote';
import { BypassSheet, Header } from '../parts/ui';
import { useV2 } from '../v2';
import { NewChatSheet } from './NewChatSheet';
import { useListsKnown } from './Home';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { takeShareDraft } from '../share';

const A = PHONE_REMOTE.app;
const KINDS = new Set<string>(PHONE_REMOTE.kinds);

/** The account a phone starts a chat with: the CLI's first account that is not billed per token (else its first). */
export function accountFor(profiles: readonly Profile[], kind: PhoneKind): Profile | undefined {
  const mine = profiles.filter((p) => p.provider === kind && !String(p.kind ?? '').startsWith('antigravity'));
  return mine.find((p) => !p.metered) ?? mine[0];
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
  const online = usePhone((s) => s.conn === 'online');
  const agents = useMemo(() => agentsOf(profiles), [profiles]);
  const [kind, setKind] = useState<PhoneKind | null>(null);
  const safety = usePhone((s) => s.safety);
  const [mode, setMode] = useState<PhoneMode>(PHONE_REMOTE.defaultMode);
  const [confirming, setConfirming] = useState(() => new URLSearchParams(window.location.search).get('preview') === 'bypass');
  const [confirmed, setConfirmed] = useState(false);
  const touched = useRef(false);
  // The same project defaults as the desktop (Trust level, Always use Bypass, the Settings default) until the person picks.
  useEffect(() => { void loadSafety(conn); }, [conn]);
  useEffect(() => { if (!touched.current) setMode(phoneStartMode(safety, projectId, PHONE_REMOTE.modes) as PhoneMode); }, [safety, projectId]);
  const pick = (m: PhoneMode) => {
    touched.current = true;
    if (m === 'bypass' && !bypassConfirmedFor(safety, projectId) && !confirmed) { setConfirming(true); return; }
    setMode(m);
  };
  const [text, setText] = useState(takeShareDraft);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const agent = kind ?? agents[0] ?? null;

  const start = async () => {
    if (!online || !agent || !text.trim() || busyRef.current) return;
    const account = accountFor(profiles, agent);
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const session = await conn.call('session.create', { projectId, kind: agent, permissionMode: mode, ...(mode === 'bypass' && confirmed ? { confirmBypass: true } : {}), ...(account ? { profileId: account.id } : {}) });
      upsertSession(session);
      await conn.call('session.send', { id: session.id, input: { text: text.trim() } });
      go({ name: 'chat', id: session.id }, true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <main className="screen screen-form">
      <Header back title={GLOSSARY.newChat} subtitle={project?.name} />
      <form id="new-chat" className="form" onSubmit={(e) => { e.preventDefault(); void start(); }}>
        <textarea className="field field-tall field-prompt" aria-label={A.firstMessagePlaceholder} aria-keyshortcuts="Control+Enter Meta+Enter" placeholder={A.firstMessagePlaceholder} value={text} data-testid="first-message"
          onChange={(e) => setText(e.target.value)} autoFocus
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && online && !busy && agent && text.trim()) { e.preventDefault(); void start(); } }} />
        {agents.length === 0 ? (known ? <p className="empty">{A.noAgents}</p> : <p className="empty">{PHONE_WEB.copy.newChatEmpty.unknownYet}</p>) : (
          <fieldset className="pick pick-row-chips">
            <legend>{A.agent}</legend>
            {agents.map((k) => (
              <button key={k} type="button" className="chip chip-big" aria-pressed={agent === k} onClick={() => setKind(k)}><BrandIcon id={k} />{AGENT_CHOICE_LABEL[k]}</button>
            ))}
          </fieldset>
        )}
        <fieldset className="pick pick-row-chips">
          <legend>{A.mode}</legend>
          {PHONE_REMOTE.modes.map((m) => (
            <button key={m} type="button" className={`chip chip-big${permissionModeInfo(m).dangerous ? ' chip-danger' : ''}`} aria-pressed={mode === m} onClick={() => pick(m)} data-testid={`mode-${m}`}>
              {permissionModeInfo(m).label}
            </button>
          ))}
          <small className="notice pick-note">{permissionModeInfo(mode).description}</small>
        </fieldset>
        {error ? <RpcNote raw={error} testID="new-chat-error" /> : null}
      </form>
      <div className="dock">
        <button type="submit" form="new-chat" className="btn btn-primary btn-big btn-wide" data-testid="start-chat" disabled={!online || busy || !agent || !text.trim()}>{busy ? A.starting : A.start}</button>
      </div>
      {confirming ? <BypassSheet onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); setConfirmed(true); setMode('bypass'); }} /> : null}
    </main>
  );
}
