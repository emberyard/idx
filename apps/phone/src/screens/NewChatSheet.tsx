import { phoneModelChoices } from '@idx/protocol/phone-model';
import { useEffect, useMemo, useRef, useState } from 'react';
import { bindOutbox, sendQueue } from '../outbox';
import { AGENT_CHOICE_LABEL, GLOSSARY, PHONE_REMOTE, permissionModeDescription, permissionModeInfo, phoneStartMode, type PhoneKind, type PhoneMode } from '@idx/protocol/config';
import { bypassAskNeeded, bypassFlag, firstSend, firstSendKey, rememberBypass, rpcReason, type FirstSendMade } from '@idx/phone-core';
import type { Session } from '@idx/protocol/schemas';
import { nameHintOf } from '@idx/protocol/name-hint';
import { SEND_LATENCY } from '@idx/protocol/config';
import { modelQueryRank } from '@idx/protocol/model-search';
import { BrandIcon } from '../parts/ui';
import { go, hrefOf, loadSafety, useConn } from '../app';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { useListsKnown } from './Home';
import { upsertSession, usePhone } from '../store';
import { loadModels, useV2 } from '../v2';
import { BypassOnce, BypassSheet, bypassNoticeDismissed, dismissBypassNotice } from '../parts/ui';
import { Icon } from '../parts/icons';
import { takeShareDraft } from '../share';
import { useKeyboardHeight } from '../keyboard';
import { accountFor, agentsOf } from './NewChat';
import { Button, ButtonLink, Chip, EmptyState, Field, Input, Notice, Select, Textarea } from '../kit';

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
/** More models than this and the Model field gets a filter above its list. */
const MODEL_FILTER_FROM = 8;

export function NewChatSheet({ projectId: initialProject }: { projectId: string }) {
  const conn = useConn();
  const known = useListsKnown();
  const projects = usePhone((s) => s.projects);
  const profiles = usePhone((s) => s.profiles);
  const safety = usePhone((s) => s.safety);
  const choices = useMemo(() => projects.filter((p) => !p.archived && !p.quick).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt), [projects]);
  const quickStart = useV2((s) => s.quickStart);
  // Unknown still offers no project (the Mac has not answered). A definite no hides it.
  const allowNone = quickStart !== false;
  const [projectId, setProjectId] = useState(allowNone ? initialProject : (initialProject || choices[0]?.id || ''));
  // Ticket 1827: the Mac can answer after the sheet opened. When "No project" goes away, a blank pick moves to the first project.
  useEffect(() => { if (!allowNone && projectId === '') setProjectId(initialProject || choices[0]?.id || ''); }, [allowNone, projectId, initialProject, choices]);
  const project = choices.find((p) => p.id === projectId);
  const pid = project?.id ?? '';
  const agents = useMemo(() => agentsOf(profiles), [profiles]);
  const [kind, setKind] = useState<PhoneKind | null>(null);
  const agent = kind ?? agents[0] ?? null;
  const account = agent ? accountFor(profiles, agent) : undefined;
  const [model, setModel] = useState('');
  const [modelQuery, setModelQuery] = useState('');
  const models = useV2((s) => (account ? s.models[account.id] : undefined));
  const [mode, setMode] = useState<PhoneMode>(PHONE_REMOTE.defaultMode);
  const touched = useRef(false);
  const [confirming, setConfirming] = useState(() => new URLSearchParams(window.location.search).get('preview') === 'bypass');
  const [noticeOff, setNoticeOff] = useState(() => bypassNoticeDismissed(pid));
  useEffect(() => { setNoticeOff(bypassNoticeDismissed(pid)); }, [pid]);
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});
  const [text, setText] = useState(() => takeShareDraft());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // IDX-1592 area 6: the form scrolls between the header and the Start bar; with the keyboard up the screen is the visible height.
  const keyboardHeight = useKeyboardHeight();

  useEffect(() => { void loadSafety(conn); }, [conn]);
  useEffect(() => { if (!touched.current && pid) setMode(phoneStartMode(safety, pid, PHONE_REMOTE.modes) as PhoneMode); }, [safety, pid]);
  useEffect(() => { if (account) void loadModels(conn, account.id); setModel(''); }, [conn, account?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const needsConfirm = (m: PhoneMode) => m === 'bypass' && bypassAskNeeded(safety, pid) && !confirmed[pid];
  const pick = (m: PhoneMode) => {
    touched.current = true;
    if (needsConfirm(m)) { setConfirming(true); return; }
    setMode(m);
  };
  // Switching project can leave Bypass chosen where it was never confirmed: fall back to the project's own default, never carry it over.
  const changeProject = (id: string) => {
    setProjectId(id);
    if (!id && mode === 'bypass') { touched.current = true; setMode(PHONE_REMOTE.defaultMode); return; }
    if (mode === 'bypass' && bypassAskNeeded(safety, id) && !confirmed[id]) { touched.current = false; setMode(phoneStartMode(safety, id, PHONE_REMOTE.modes) as PhoneMode); }
  };
  const whyOff = busy ? null : !agent ? PHONE_WEB.copy.startWhy.noAgent : pid === '' && !allowNone ? PHONE_WEB.copy.startWhy.noProject : text.trim() === '' ? PHONE_WEB.copy.startWhy.noText : pid && needsConfirm(mode) ? PHONE_WEB.copy.startWhy.confirmBypass : null;
  const modes = PHONE_REMOTE.modes.filter((m) => pid || m !== 'bypass');
  const ready = !busy && !!agent && text.trim() !== '' && (pid ? !needsConfirm(mode) : allowNone && mode !== 'bypass');

  // A first send that failed keeps the chat it made; the next tap sends into it (never a second chat or folder).
  const made = useRef<FirstSendMade<Session> | null>(null);
  const start = async () => {
    if (!ready || !agent) return;
    if (text.length > SEND_LATENCY.phoneMaxChars) { setError(SEND_LATENCY.copy.phoneTooLong(SEND_LATENCY.phoneMaxChars)); return; }
    setBusy(true);
    setError(null);
    try {
      const create = async (): Promise<Session> => (pid ? conn.call('session.create', {
        projectId: pid, kind: agent, permissionMode: mode,
        ...bypassFlag(mode),
        ...(account ? { profileId: account.id } : {}),
        ...(model ? { model } : {}),
      }) : (await conn.call('session.quickStart', {
        kind: agent, permissionMode: mode,
        ...(account ? { profileId: account.id } : {}),
        ...(model ? { model } : {}),
        firstPrompt: nameHintOf(text),
      })).session);
      const session = await firstSend({
        made: made.current, key: firstSendKey([pid, agent, account?.id, model, mode]), create,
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
    <main className="screen screen-form screen-form-split" data-testid="new-chat-sheet"
      {...(keyboardHeight !== null ? { 'data-keyboard': '', style: { '--idx-vv-height': `${keyboardHeight}px` } as React.CSSProperties } : {})}>
      <header className="bar bar-sheet">
        <Button variant="quiet" className="bar-text-btn" data-testid="sheet-cancel" onClick={() => (window.history.length > 1 ? window.history.back() : window.location.replace('#/'))}>{N.cancel}</Button>
        <div className="bar-title bar-title-center"><h1>{N.title}</h1>{pid ? <p className="bar-sub" data-testid="new-chat-sub">{[choices.find((p) => p.id === pid)?.name, agent ? AGENT_CHOICE_LABEL[agent] : null].filter(Boolean).join(' · ')}</p> : null}</div>
        <span />
      </header>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void start(); }}>
        {/* IDX-922: the message first (ChatGPT's and the iPhone app's order); where and how it runs are chips under it. */}
        {/* IDX-1256: the ask is one raised box (the chat's message box); the suggestions sit right under it. */}
        <div className="composer-box newchat-box">
          <Textarea bare aria-label={N.prompt} placeholder={N.prompt} value={text} data-testid="first-message" onChange={(e) => setText(e.target.value)} autoFocus />
        </div>
        <div className="chips newchat-templates" data-testid="sheet-templates" role="group" aria-label={N.templates}>
          {(pid ? N.templatesList : N.templatesNoProject).map((t) => <Chip key={t.id} variant="value" data-testid={`template-${t.id}`} onClick={() => setText((cur) => (cur.trim() === '' ? t.text : `${cur.trimEnd()}\n${t.text}`))}>{t.label}</Chip>)}
        </div>
        <div className="newchat-opts">
        {/* IDX-1185 PH-55: prompt, Project, CLI (hidden when there is one), Model, Mode, then suggestions. */}
        {choices.length === 0 && !known ? <EmptyState data-testid="new-chat-unknown">{E.unknownYet}</EmptyState> : choices.length === 0 && !allowNone ? (
          <EmptyState>
            <p data-testid="new-chat-update-mac">{E.updateMac}</p>
            <ButtonLink variant="primary" data-testid="new-chat-new-project" href={hrefOf({ name: 'new-project' })}>{A.newProject}</ButtonLink>
          </EmptyState>
        ) : (
          <Field label={N.project}>
            <Select data-testid="sheet-project" value={pid} onChange={(e) => changeProject(e.target.value)}>
              {allowNone ? <option value="">{GLOSSARY.noProject}</option> : null}
              {choices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
            {choices.length === 0 ? <Notice as="small" data-testid="new-chat-no-projects">{E.noProjectsYet}</Notice> : null}
            {!pid && mode === 'bypass' ? <Notice as="small" data-testid="bypass-needs-project">{E.bypassNeedsProject}</Notice> : null}
          </Field>
        )}
        {agents.length === 0 ? (known ? <EmptyState>{A.noAgents}</EmptyState> : null) : agents.length === 1 ? null : (
          <fieldset className="pick pick-row-chips">
            <legend>{N.cli}</legend>
            {agents.map((k) => <Chip key={k} variant="filter" big aria-pressed={agent === k} data-testid={`sheet-cli-${k}`} onClick={() => setKind(k)}><BrandIcon id={k} />{AGENT_CHOICE_LABEL[k]}</Chip>)}
          </fieldset>
        )}
        <Field label={N.model}>
          {/* A filter only when the list is long enough to need one. */}
          {(models?.models.length ?? 0) > MODEL_FILTER_FROM ? <Input data-testid="sheet-model-search" aria-label={N.model} value={modelQuery} onChange={(e) => setModelQuery(e.target.value)} placeholder={N.model} /> : null}
          <Select data-testid="sheet-model" value={model} onChange={(e) => setModel(e.target.value)} disabled={!account}>
            <option value="">{N.modelDefault}</option>
            {phoneModelChoices(account?.provider ?? '', models?.models ?? []).filter((m) => !m.isDefault && modelQueryRank(modelQuery, { id: m.value, name: m.displayName }) !== null).map((m) => <option key={m.value} value={m.value}>{m.displayName} ({m.value})</option>)}
          </Select>
          {models?.loading ? <Notice as="small">{N.modelsLoading}</Notice> : models && models.models.length === 0 ? <Notice as="small">{N.modelsNone}</Notice> : null}
        </Field>
        <fieldset className="pick pick-row-chips">
          <legend>{N.mode}</legend>
          {modes.map((m) => (
            <Chip key={m} variant="filter" big aria-pressed={mode === m} onClick={() => pick(m)} data-testid={`mode-${m}`}>
              <span>{permissionModeInfo(m).label}</span>
              {mode === m ? <Icon name="check" /> : null}
            </Chip>
          ))}
          <Notice as="small" className="pick-note" data-testid="mode-note">{permissionModeDescription(mode, 'claude', safety.bypassHeld)}</Notice>
          {mode === 'bypass' && !noticeOff ? <BypassOnce held={safety.bypassHeld} onDismiss={() => { dismissBypassNotice(pid); setNoticeOff(true); }} /> : null}
        </fieldset>
        </div>
        {error ? <p className="error-text" role="alert">{error}</p> : null}
      </form>
      <div className="dock">
        {whyOff ? <p className="msg-meta" data-testid="start-why">{whyOff}</p> : null}
        <Button variant="primary" size="big" wide data-testid="start-chat" disabled={!ready} onClick={() => void start()}>{busy ? N.starting : N.start}</Button>
      </div>
      {confirming ? <BypassSheet onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); rememberBypass(pid); setConfirmed((c) => ({ ...c, [pid]: true })); setMode('bypass'); }} /> : null}
    </main>
  );
}
