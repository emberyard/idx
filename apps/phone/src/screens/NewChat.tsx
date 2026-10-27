import { useMemo, useState } from 'react';
import { AGENT_CHOICE_LABEL, GLOSSARY, PHONE_REMOTE, permissionModeInfo, type PhoneKind, type PhoneMode } from '@idx/protocol/config';
import type { Profile } from '@idx/protocol/schemas';
import { go, useConn } from '../app';
import { upsertSession, usePhone } from '../store';
import { Header } from '../parts/ui';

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

/** New chat in a project: agent, mode (never Bypass from a phone) and the first message; nothing is made until Start. */
export function NewChat({ projectId }: { projectId: string }) {
  const conn = useConn();
  const project = usePhone((s) => s.projects.find((p) => p.id === projectId));
  const profiles = usePhone((s) => s.profiles);
  const agents = useMemo(() => agentsOf(profiles), [profiles]);
  const [kind, setKind] = useState<PhoneKind | null>(null);
  const [mode, setMode] = useState<PhoneMode>(PHONE_REMOTE.defaultMode);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const agent = kind ?? agents[0] ?? null;

  const start = async () => {
    if (!agent || !text.trim()) return;
    const account = accountFor(profiles, agent);
    setBusy(true);
    setError(null);
    try {
      const session = await conn.call('session.create', { projectId, kind: agent, permissionMode: mode, ...(account ? { profileId: account.id } : {}) });
      upsertSession(session);
      await conn.call('session.send', { id: session.id, input: { text: text.trim() } });
      go({ name: 'chat', id: session.id }, true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <main className="screen">
      <Header back title={GLOSSARY.newChat} subtitle={project?.name} />
      <form className="form" onSubmit={(e) => { e.preventDefault(); void start(); }}>
        {agents.length === 0 ? <p className="empty">{A.noAgents}</p> : (
          <fieldset className="pick">
            <legend>{A.agent}</legend>
            {agents.map((k) => (
              <button key={k} type="button" className="choice" aria-pressed={agent === k} onClick={() => setKind(k)}>{AGENT_CHOICE_LABEL[k]}</button>
            ))}
          </fieldset>
        )}
        <fieldset className="pick">
          <legend>{A.mode}</legend>
          {PHONE_REMOTE.modes.map((m) => (
            <button key={m} type="button" className="choice" aria-pressed={mode === m} onClick={() => setMode(m)}>
              <span>{permissionModeInfo(m).label}</span><small>{permissionModeInfo(m).description}</small>
            </button>
          ))}
        </fieldset>
        <textarea className="field field-tall" aria-label={A.firstMessagePlaceholder} placeholder={A.firstMessagePlaceholder} value={text} data-testid="first-message"
          onChange={(e) => setText(e.target.value)} />
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        <button type="submit" className="btn btn-primary btn-wide" data-testid="start-chat" disabled={busy || !agent || !text.trim()}>{busy ? A.starting : A.start}</button>
      </form>
    </main>
  );
}
