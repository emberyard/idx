import { PROJECTS_PAGE } from '#config';
import { QUICK_ENTRY } from '@idx/protocol/config-quick-entry';
import { newClientId } from '@idx/protocol/client-id';
import { type ClipboardEvent, type KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';
import { AttachmentStrip } from '../composer/AttachmentStrip';
import { loadAttachments, saveAttachments, useAttachments } from '../composer/attachments';
import { usePickers } from '../composer/pickers/pickerState';
import { PickerWords } from '../composer/pickers/PickerWords';
import { SwitchTray, switcherScope, useSwitcher } from '../composer/switcher/ModelSwitcher';
import { preload } from '../host/preload';
import { ProjectMenu } from '../newchat/InRow';
import type { StartAgain } from '../store/actions';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { hydrate, loadAllSessions } from '../store/hydrate';
import { isAntigravity } from '../store/profiles';
import { draftMemory } from '../store/restoreMemory';
import { isListedProject, projectLabel } from '../store/selectors';
import type { IdxState } from '../store/store';
import { Button } from '../ui';
import { moveFocus, noteCommandPress } from '../ui/focusPolicy';
import { useToasts } from '../ui/Toast';
import { WorkLines } from './WorkLines';

const Q = QUICK_ENTRY;
const C = Q.copy;
const KEY = Q.windowId;
/** ⌘ keys that edit text stay with the box; every other one would act on a window that is not in front. */
const EDIT_KEYS = new Set(['a', 'c', 'v', 'x', 'z', 'y', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'backspace', 'delete']);

type Note = { kind: 'busy' | 'started' | 'error'; text: string; chat?: { projectId: string; sessionId: string } } | null;
/** A chat that was made while the words did not reach it, with what it was made from. */
interface Again extends StartAgain { text: string; picks: string }

const readJson = <T,>(key: string): T | null => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null; } catch { return null; } };
const writeJson = (key: string, v: unknown): void => { try { if (v === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage full or blocked: this run still has it */ } };

/** The project used last: opened, or a chat started in it. */
function lastUsedProject(s: IdxState): string | null {
  const at = new Map<string, number>();
  for (const p of Object.values(s.projects)) if (isListedProject(p)) at.set(p.id, p.lastOpenedAt);
  for (const x of Object.values(s.sessions)) { const t = at.get(x.projectId); if (t !== undefined && x.createdAt > t) at.set(x.projectId, x.createdAt); }
  return [...at].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}
const sentence = (t: string): string => (t === '' || /[.!?]$/.test(t.trim()) ? t.trim() : `${t.trim()}.`);
const picksOf = (s: IdxState): string => JSON.stringify([s.activeProjectId, s.draft.profileId, s.draft.model, s.draft.mode, s.draft.chatOptions ?? null]);

/** ticket 1908: reads the host like any window, then keeps every project at hand (the panel has no tabs of its own). */
function useBoot(): void {
  const client = useClient();
  const store = useIdxStore();
  useEffect(() => {
    let gone = false;
    let off: () => void = () => {};
    void hydrate(client, store).then((f) => { if (gone) { f(); return; } off = f; void loadAllSessions(client, store); });
    const all = store.subscribe((s, was) => {
      if (s.projects === was.projects) return;
      const ids = Object.values(s.projects).filter(isListedProject).map((p) => p.id);
      if (ids.join() !== s.windowProjectIds.join()) store.setState({ windowProjectIds: ids });
    });
    return () => { gone = true; off(); all(); };
  }, [client, store]);
}

export function QuickEntry() {
  useBoot();
  const actions = useActions();
  const store = useIdxStore();
  const bridge = preload().quickEntry;
  const ready = useIdx((s) => s.boot.status === 'ready');
  const projectId = useIdx((s) => s.activeProjectId);
  const project = useIdx((s) => (s.activeProjectId ? s.projects[s.activeProjectId] : undefined));
  const [shown, setShown] = useState(false);
  const [text, setText] = useState(() => draftMemory.get(KEY)?.text ?? '');
  const [note, setNote] = useState<Note>(null);
  const att = useAttachments();
  const box = useRef<HTMLTextAreaElement>(null);
  const modelWord = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  const shownRef = useRef(false);
  const again = useRef<Again | null>(readJson<Again>(Q.storage.retry));
  const textRef = useRef(text);
  textRef.current = text;
  const empty = text.trim() === '' && att.items.length === 0;

  // The words and files outlive the panel, the window and the app.
  const { reset } = att;
  useEffect(() => { const saved = draftMemory.get(KEY); if (saved && saved.attachments.length > 0) reset(loadAttachments(saved.attachments)); }, [reset]);
  useEffect(() => { draftMemory.set(KEY, { text, attachments: saveAttachments(att.items) }); }, [text, att.items]);

  /** An empty box opens on what New chat would: the project used last (or none, when that was the last choice here), with its agent and model. */
  const freshPlace = useCallback(() => {
    const s = store.getState();
    if (s.boot.status !== 'ready') return;
    actions.blankDraftIn(readJson<string>(Q.storage.place) === 'none' ? null : lastUsedProject(s));
  }, [actions, store]);
  const kept = useRef(false);
  useEffect(() => { if (ready && !kept.current) { kept.current = true; freshPlace(); } }, [ready, freshPlace]);

  // Its project was archived or deleted meanwhile: the words stay and go where a new chat goes now.
  const gone = projectId !== null && (project === undefined || !isListedProject(project));
  useEffect(() => { if (ready && gone && !busy.current) freshPlace(); }, [ready, gone, freshPlace]);

  /** Nothing said or opened last time is there next time. */
  const closeLists = (): void => {
    usePickers.getState().close();
    useSwitcher.getState().close();
    for (const t of useToasts.getState().items) useToasts.getState().dismiss(t.id);
  };
  const hide = useCallback(() => { draftMemory.flush(); void bridge?.hide(); }, [bridge]);

  useEffect(() => {
    const offShow = bridge?.onShow(({ zoom }) => {
      document.documentElement.style.setProperty('--idx-zoom', String(zoom));
      shownRef.current = true;
      passing.current = false; // main opens it taking clicks
      closeLists();
      setShown(true);
      if (!busy.current) setNote((n) => (n?.kind === 'error' ? n : null));
      if (textRef.current.trim() === '' && att.itemsRef.current.length === 0 && !busy.current) freshPlace();
      noteCommandPress(); // the key was a press this page never saw
      const el = box.current;
      if (el && moveFocus(el)) el.setSelectionRange(el.value.length, el.value.length);
    });
    const offHidden = bridge?.onHidden(() => { shownRef.current = false; setShown(false); closeLists(); draftMemory.flush(); });
    return () => { offShow?.(); offHidden?.(); };
  }, [bridge, freshPlace, att.itemsRef]);

  // "Started in …" goes by itself; typing the next one keeps the panel.
  useEffect(() => {
    if (note?.kind !== 'started' || !shown) return undefined;
    const t = window.setTimeout(() => { if (textRef.current.trim() === '') { setNote(null); hide(); } }, Q.startedMs);
    return () => window.clearTimeout(t);
  }, [note, shown, hide]);

  // The window is larger than the panel: a click beside it belongs to the app underneath.
  const passing = useRef(false);
  useEffect(() => {
    const clear = (t: EventTarget | null): boolean => t === document.documentElement || t === document.body || (t instanceof HTMLElement && t.dataset.quickClear !== undefined);
    const move = (e: MouseEvent): void => { const on = clear(e.target); if (on !== passing.current) { passing.current = on; void bridge?.passClicks(on); } };
    const down = (e: MouseEvent): void => { if (clear(e.target)) hide(); };
    const stop = (e: Event): void => e.preventDefault();
    window.addEventListener('mousemove', move);
    window.addEventListener('mousedown', down);
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mousedown', down); window.removeEventListener('dragover', stop); window.removeEventListener('drop', stop); };
  }, [bridge, hide]);

  // A picker's "Add an account" and the like live in the app's Settings.
  useEffect(() => store.subscribe((s) => { if (s.view === 'settings') { store.setState({ view: 'chat' }); void bridge?.open({ to: 'settings' }); } }), [store, bridge]);

  const send = async (): Promise<void> => {
    const body = textRef.current.trim();
    if (busy.current || (body === '' && att.itemsRef.current.length === 0)) return;
    const s = store.getState();
    if (s.boot.status !== 'ready') { setNote({ kind: 'error', text: C.offline }); return; }
    if (att.preparingRef.current > 0) { setHeld(att.refusals.current); return; } // ticket 1925: it goes when the file is in
    if (att.failed.length > 0) return; // its chip says why, with Retry and Remove
    const profile = s.profiles.find((p) => p.id === s.draft.profileId);
    if (isAntigravity(profile)) { setNote({ kind: 'error', text: C.terminalOnly(profile?.label ?? '') }); return; }
    const picks = picksOf(s);
    const place = s.activeProjectId;
    const where = place ? projectLabel(s.projects[place]!) : null;
    const prior = again.current && again.current.picks === picks ? again.current : null;
    const files = att.itemsRef.current.map((a) => a.id);
    busy.current = true;
    setNote({ kind: 'busy', text: C.sending });
    const r = await actions.startInBackground({
      text: att.compose(body), attachments: att.refs,
      ...(prior ? { again: { sessionId: prior.sessionId, id: prior.text === body ? prior.id : newClientId() } } : {}),
    }).catch((e: unknown) => ({ ok: false as const, reason: e instanceof Error ? e.message : String(e), again: undefined }));
    busy.current = false;
    if (r.ok) {
      again.current = null;
      writeJson(Q.storage.retry, null);
      writeJson(Q.storage.place, place ? null : 'none');
      // Only what went goes: words and files added while it was starting stay for the next one.
      setText((now) => (now.trimStart().startsWith(body) ? now.trimStart().slice(body.length).trimStart() : now));
      for (const id of files) att.remove(id);
      textRef.current = '';
      requestAnimationFrame(() => draftMemory.flush());
      const chat = store.getState().sessions[r.sessionId];
      setNote(shownRef.current ? { kind: 'started', text: where ? C.startedIn(where) : C.startedNoProject, ...(chat ? { chat: { projectId: chat.projectId, sessionId: chat.id } } : {}) } : null);
      return;
    }
    again.current = r.again ? { ...r.again, text: body, picks } : null;
    writeJson(Q.storage.retry, again.current);
    setNote({ kind: 'error', text: [r.again ? C.notSent : C.notStarted, sentence(r.reason), r.again ? '' : C.kept].filter(Boolean).join(' ') });
    if (!shownRef.current) void bridge?.notStarted();
  };

  const [held, setHeld] = useState<number | null>(null);
  useEffect(() => {
    if (held === null || att.preparing > 0) return;
    setHeld(null);
    if (held === att.refusals.current) void send();
  });

  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); hide(); return; }
    if (e.metaKey && !EDIT_KEYS.has(e.key.toLowerCase()) && e.key !== 'Enter') { e.preventDefault(); if (e.key.toLowerCase() === 'w') hide(); }
  };
  const onBoxKey = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); return; }
    if (e.key === 'ArrowDown' && textRef.current === '') { const first = document.querySelector<HTMLElement>('[data-quick-line]'); if (first) { e.preventDefault(); first.focus(); } }
  };
  const onPaste = (e: ClipboardEvent): void => {
    const files = [...e.clipboardData.files];
    if (files.length === 0) return;
    e.preventDefault();
    void att.addFiles(files, 'paste');
  };
  // What the shared pickers and attachments say in a toast elsewhere is said on the panel's own line.
  const said = useToasts((t) => t.items.findLast((i) => !i.leaving && i.tone !== 'success'));
  const line = note ?? (said ? { kind: 'error' as const, text: [said.title, said.description].filter(Boolean).join('. ') } : null);
  const toBox = (): void => { noteCommandPress(); moveFocus(box.current); };
  const scope = switcherScope(null, projectId);

  return (
    <div data-quick-clear="" onKeyDown={onKeyDown} style={{ padding: Q.panel.gutter }} className="flex h-full flex-col items-center">
      <section data-quick-panel="" aria-label={C.name} style={{ maxWidth: Q.panel.width }} className="composer-surface flex w-full flex-col">
        {att.items.length > 0 ? <div className="px-3 pt-3"><AttachmentStrip items={att.items} onRemove={att.remove} onReplace={att.replace} /></div> : null}
        <textarea ref={box} data-testid="quick-box" aria-label={C.label} placeholder={C.placeholder} rows={1} value={text} spellCheck
          onChange={(e) => { setText(e.target.value); if (note && note.kind !== 'busy') setNote(null); }} onKeyDown={onBoxKey} onPaste={onPaste}
          style={{ maxHeight: `calc(${Q.maxLines} * 1lh + var(--spacing) * 4)` }}
          className="w-full resize-none overflow-y-auto bg-transparent pr-5 text-foreground outline-none [field-sizing:content] placeholder:text-muted-foreground" />
        <div className="flex min-w-0 items-center gap-1 px-3.5 pt-1 pb-2">
          <ProjectMenu canAdd={false} trigger={(p) => (
            <Button {...p} look="text" variant="ghost" size="sm" data-picker="project" aria-label={`${C.project}: ${project ? projectLabel(project) : PROJECTS_PAGE.noProject}`} className="min-w-0 max-w-48 shrink border-0 text-muted-foreground shadow-none hover:text-foreground">
              <span className="truncate">{project ? projectLabel(project) : PROJECTS_PAGE.noProject}</span>
            </Button>
          )} />
          <PickerWords scope={scope} modelAnchor={modelWord} merged={false} brief />
          <SwitchTray scope={scope} anchorRef={modelWord} typed="" takeText={() => undefined} focusComposer={toBox} />
          <Button data-testid="quick-send" size="sm" variant={empty ? 'secondary' : 'primary'} disabled={empty || note?.kind === 'busy'} onClick={() => void send()} className="ml-auto shrink-0">{C.send}</Button>
        </div>
        {line ? (
          <div role="status" data-testid="quick-note" data-kind={line.kind} className="flex min-w-0 items-center gap-3 border-t border-separator px-5.5 py-2 type-ui">
            <span className={line.kind === 'error' ? 'min-w-0 [overflow-wrap:anywhere] text-foreground' : 'min-w-0 truncate text-muted-foreground'}>{line.text}</span>
            {line.kind === 'started' && 'chat' in line && line.chat ? <Button data-testid="quick-open" size="sm" variant="quiet" className="ml-auto shrink-0" onClick={() => { setNote(null); void bridge?.open({ to: 'chat', ...line.chat! }); }}>{C.open}</Button> : null}
          </div>
        ) : null}
        {shown && ready && empty && !line ? <WorkLines onOpen={(chat) => void bridge?.open({ to: 'chat', ...chat })} onLeave={toBox} /> : null}
      </section>
    </div>
  );
}
