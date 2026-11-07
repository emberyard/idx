import { useEffect, useMemo, useRef, useState } from 'react';
import { AGENT_CHOICE_LABEL, PHONE_REMOTE, bypassConfirmedFor, permissionModeInfo, phoneStartMode, type PhoneKind, type PhoneMode } from '@idx/protocol/config';
import { BrandIcon } from '../parts/ui';
import { go, hrefOf, loadSafety, useConn } from '../app';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { useListsKnown } from './Home';
import { upsertSession, usePhone } from '../store';
import { loadModels, useV2 } from '../v2';
import { RpcNote } from '../parts/RpcNote';
import { BypassSheet } from '../parts/ui';
import { takeShareDraft } from '../share';
import { accountFor, agentsOf } from './NewChat';

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.v2.newChat;
const E = PHONE_WEB.copy.newChatEmpty;

/**
 * IDX-746 P7 (lab screen 6, variant A): New chat as one sheet. Project, CLI, model, mode and the prompt on one screen, with starter
 * templates under the prompt (they fill the box, never send). Smart defaults: the project you came from (else the most recently opened),
 * the first CLI this Mac has an account for, the CLI's default model, and the project's own start mode (the desktop's rule).
 * IDX-922: the message comes first, the choices are chips under it and Start is a full-width button above the keyboard. The disabled
 * "Run on N agents" placeholder is gone (a promise is not a control). Nothing is created until Start.
 */
export function NewChatSheet({ projectId: initialProject }: { projectId: string }) {
  const conn = useConn();
  const known = useListsKnown();
  const projects = usePhone((s) => s.projects);
  const profiles = usePhone((s) => s.profiles);
  const safety = usePhone((s) => s.safety);
  const online = usePhone((s) => s.conn === 'online');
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
  const [confirming, setConfirming] = useState(() => new URLSearchParams(window.location.search).get('preview') === 'bypass');
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});
  const [text, setText] = useState(() => takeShareDraft());
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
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
  const ready = online && !busy && !!agent && !!pid && text.trim() !== '' && !needsConfirm(mode);

  const start = async () => {
    if (!ready || !agent || busyRef.current) return;
    busyRef.current = true;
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
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <main className="screen screen-form" data-testid="new-chat-sheet">
      <header className="bar bar-sheet">
        <button type="button" className="btn btn-quiet bar-text-btn" data-testid="sheet-cancel" onClick={() => (window.history.length > 1 ? window.history.back() : window.location.replace('#/'))}>{N.cancel}</button>
        <div className="bar-title bar-title-center"><h1>{N.title}</h1></div>
        <span />
      </header>
      <form id="new-chat-sheet" className="form" onSubmit={(e) => { e.preventDefault(); void start(); }}>
        {/* IDX-922: the message first (ChatGPT's and the iPhone app's order); where and how it runs are chips under it. */}
        <textarea className="field field-tall field-prompt" aria-label={N.prompt} aria-keyshortcuts="Control+Enter Meta+Enter" placeholder={N.prompt} value={text} data-testid="first-message" onChange={(e) => setText(e.target.value)} autoFocus
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && ready) { e.preventDefault(); void start(); } }} />
        <div className="chips" data-testid="sheet-templates" role="group" aria-label={N.templates}>
          {N.templatesList.map((t) => <button key={t.id} type="button" className="chip" data-testid={`template-${t.id}`} onClick={() => setText(t.text)}>{t.label}</button>)}
        </div>
        {/* IDX-922: before the Mac answers there is nothing to pick yet (never "no agent is set up"); with no projects, add one here. */}
        {choices.length === 0 ? (known ? (
          <div className="empty-hero" data-testid="new-chat-no-projects">
            <p>{E.noProjectsYet}</p>
            <a className="btn btn-primary" href={hrefOf({ name: 'new-project' })}>{A.newProject}</a>
          </div>
        ) : <p className="empty" data-testid="new-chat-unknown">{E.unknownYet}</p>) : (
          <label className="pick-row"><span className="pick-label">{N.project}</span>
            <select className="field select" data-testid="sheet-project" value={pid} onChange={(e) => changeProject(e.target.value)}>
              {choices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
        {agents.length === 0 ? (known ? <p className="empty">{A.noAgents}</p> : null) : (
          <fieldset className="pick pick-row-chips">
            <legend>{N.cli}</legend>
            {agents.map((k) => <button key={k} type="button" className="chip chip-big" aria-pressed={agent === k} data-testid={`sheet-cli-${k}`} onClick={() => setKind(k)}><BrandIcon id={k} />{AGENT_CHOICE_LABEL[k]}</button>)}
          </fieldset>
        )}
        <details className="fold">
          <summary>{PHONE_WEB.copy.howItRuns}</summary>
        <label className="pick-row"><span className="pick-label">{N.model}</span>
          <select className="field select" data-testid="sheet-model" value={model} onChange={(e) => setModel(e.target.value)} disabled={!account}>
            <option value="">{N.modelDefault}</option>
            {(models?.models ?? []).filter((m) => !m.isDefault).map((m) => <option key={m.value} value={m.value}>{m.displayName}</option>)}
          </select>
          {models?.loading ? <small className="notice">{N.modelsLoading}</small> : models && models.models.length === 0 ? <small className="notice">{N.modelsNone}</small> : null}
        </label>
        <fieldset className="pick pick-row-chips">
          <legend>{N.mode}</legend>
          {PHONE_REMOTE.modes.map((m) => (
            <button key={m} type="button" className={`chip chip-big${permissionModeInfo(m).dangerous ? ' chip-danger' : ''}`} aria-pressed={mode === m} onClick={() => pick(m)} data-testid={`mode-${m}`}>
              {permissionModeInfo(m).label}
            </button>
          ))}
          <small className="notice pick-note" data-testid="mode-note">{permissionModeInfo(mode).description}</small>
        </fieldset>
        </details>
        {error ? <p className="error-text" role="alert">{error}</p> : null}
      </form>
      <div className="dock">
        <button type="submit" form="new-chat-sheet" className="btn btn-primary btn-big btn-wide" data-testid="start-chat" disabled={!ready}>{busy ? N.starting : N.start}</button>
      </div>
      {confirming ? <BypassSheet onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); setConfirmed((c) => ({ ...c, [pid]: true })); setMode('bypass'); }} /> : null}
    </main>
  );
}
