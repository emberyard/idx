import { useEffect, useMemo, useRef, useState } from 'react';
import { AGENT_CHOICE_LABEL, PHONE_REMOTE, bypassConfirmedFor, permissionModeInfo, phoneStartMode, type PhoneKind, type PhoneMode } from '@idx/protocol/config';
import { BrandIcon } from '../parts/ui';
import { go, loadSafety, useConn } from '../app';
import { upsertSession, usePhone } from '../store';
import { loadModels, useV2 } from '../v2';
import { BypassSheet } from '../parts/ui';
import { accountFor, agentsOf } from './NewChat';

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.v2.newChat;

/**
 * IDX-746 P7 (lab screen 6, variant A): New chat as one sheet. Project, CLI, model, mode and the prompt on one screen, with starter
 * templates under the prompt (they fill the box, never send). Smart defaults: the project you came from (else the most recently opened),
 * the first CLI this Mac has an account for, the CLI's default model, and the project's own start mode (the desktop's rule).
 * "Run on N agents" is a disabled placeholder. Nothing is created until Start.
 */
export function NewChatSheet({ projectId: initialProject }: { projectId: string }) {
  const conn = useConn();
  const projects = usePhone((s) => s.projects);
  const profiles = usePhone((s) => s.profiles);
  const safety = usePhone((s) => s.safety);
  const choices = useMemo(() => projects.filter((p) => !p.archived && !p.quick).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt), [projects]);
  const [projectId, setProjectId] = useState(initialProject);
  const project = choices.find((p) => p.id === projectId) ?? (initialProject ? undefined : choices[0]);
  const pid = project?.id ?? '';
  const agents = useMemo(() => agentsOf(profiles), [profiles]);
  const [kind, setKind] = useState<PhoneKind | null>(null);
  const agent = kind ?? agents[0] ?? null;
  const account = agent ? accountFor(profiles, agent) : undefined;
  const [model, setModel] = useState('');
  const models = useV2((s) => (account ? s.models[account.id] : undefined));
  const [mode, setMode] = useState<PhoneMode>(PHONE_REMOTE.defaultMode);
  const touched = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { void loadSafety(conn); }, [conn]);
  useEffect(() => { if (!touched.current && pid) setMode(phoneStartMode(safety, pid, PHONE_REMOTE.modes) as PhoneMode); }, [safety, pid]);
  useEffect(() => { if (account) void loadModels(conn, account.id); setModel(''); }, [conn, account?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const needsConfirm = (m: PhoneMode) => m === 'bypass' && !bypassConfirmedFor(safety, pid) && !confirmed[pid];
  const pick = (m: PhoneMode) => {
    touched.current = true;
    if (needsConfirm(m)) { setConfirming(true); return; }
    setMode(m);
  };
  // Switching project can leave Bypass chosen where it was never confirmed: fall back to the project's own default, never carry it over.
  const changeProject = (id: string) => {
    setProjectId(id);
    if (mode === 'bypass' && !bypassConfirmedFor(safety, id) && !confirmed[id]) { touched.current = false; setMode(phoneStartMode(safety, id, PHONE_REMOTE.modes) as PhoneMode); }
  };
  const ready = !busy && !!agent && !!pid && text.trim() !== '' && !needsConfirm(mode);

  const start = async () => {
    if (!ready || !agent) return;
    setBusy(true);
    setError(null);
    try {
      const session = await conn.call('session.create', {
        projectId: pid, kind: agent, permissionMode: mode,
        ...(mode === 'bypass' && confirmed[pid] ? { confirmBypass: true } : {}),
        ...(account ? { profileId: account.id } : {}),
        ...(model ? { model } : {}),
      });
      upsertSession(session);
      await conn.call('session.send', { id: session.id, input: { text: text.trim() } });
      go({ name: 'chat', id: session.id }, true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <main className="screen" data-testid="new-chat-sheet">
      <header className="bar">
        <button type="button" className="btn btn-small btn-quiet" data-testid="sheet-cancel" onClick={() => (window.history.length > 1 ? window.history.back() : window.location.replace('#/'))}>{N.cancel}</button>
        <div className="bar-title"><h1>{N.title}</h1></div>
        <button type="button" className="btn btn-small btn-primary" data-testid="start-chat" disabled={!ready} onClick={() => void start()}>{busy ? N.starting : N.start}</button>
      </header>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void start(); }}>
        {choices.length === 0 ? <p className="empty">{N.noProjects}</p> : (
          <label className="pick-row"><span className="pick-label">{N.project}</span>
            <select className="field" data-testid="sheet-project" value={pid} onChange={(e) => changeProject(e.target.value)}>
              {choices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
        {agents.length === 0 ? <p className="empty">{A.noAgents}</p> : (
          <fieldset className="pick">
            <legend>{N.cli}</legend>
            {agents.map((k) => <button key={k} type="button" className="choice" aria-pressed={agent === k} data-testid={`sheet-cli-${k}`} onClick={() => setKind(k)}><BrandIcon id={k} />{AGENT_CHOICE_LABEL[k]}</button>)}
          </fieldset>
        )}
        <label className="pick-row"><span className="pick-label">{N.model}</span>
          <select className="field" data-testid="sheet-model" value={model} onChange={(e) => setModel(e.target.value)} disabled={!account}>
            <option value="">{N.modelDefault}</option>
            {(models?.models ?? []).filter((m) => !m.isDefault).map((m) => <option key={m.value} value={m.value}>{m.displayName}</option>)}
          </select>
          {models?.loading ? <small className="notice">{N.modelsLoading}</small> : models && models.models.length === 0 ? <small className="notice">{N.modelsNone}</small> : null}
        </label>
        <fieldset className="pick">
          <legend>{N.mode}</legend>
          {PHONE_REMOTE.modes.map((m) => (
            <button key={m} type="button" className="choice" aria-pressed={mode === m} onClick={() => pick(m)} data-testid={`mode-${m}`}>
              <span>{permissionModeInfo(m).label}</span><small>{permissionModeInfo(m).description}</small>
            </button>
          ))}
        </fieldset>
        <textarea className="field field-tall" aria-label={N.prompt} placeholder={N.prompt} value={text} data-testid="first-message" onChange={(e) => setText(e.target.value)} />
        <fieldset className="pick" data-testid="sheet-templates">
          <legend>{N.templates}</legend>
          {N.templatesList.map((t) => <button key={t.id} type="button" className="choice" data-testid={`template-${t.id}`} onClick={() => setText(t.text)}>{t.label}</button>)}
        </fieldset>
        <button type="button" className="btn btn-wide" disabled aria-disabled="true" data-testid="sheet-agents" title={N.agentsHint}>{N.agentsLabel(N.agentsCount)}</button>
        <small className="notice">{N.agentsHint}</small>
        {error ? <p className="error-text" role="alert">{error}</p> : null}
      </form>
      {confirming ? <BypassSheet onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); setConfirmed((c) => ({ ...c, [pid]: true })); setMode('bypass'); }} /> : null}
    </main>
  );
}
