import { failToast } from '../ui/Toast';
import { FAIL_TITLE } from '@idx/protocol/config-plain-failure';
import { CLI_FEATURES, REWIND, plainChatText } from '#config';
import { SquareTerminal } from 'lucide-react';
import { type KeyboardEvent, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { startFork } from '../chat/ForkToCli';
import { chatCli } from '../chat/cliFeatures';
import { isAntigravityAgent } from '../store/profiles';
import { EMPTY_MESSAGES } from '../store/store';
import { Button, Card, Kbd, Listbox, Popover, Radio, RadioGroup, Skeleton, Truncate } from '../ui';
import type { Message, RewindMode, RewindPlan } from '../host/rpc';
import { useRewind } from './rewindStore';
import { SnapshotRestore } from './SnapshotRestore';
import { moveFocus } from '../ui/focusPolicy';

const C = REWIND.copy;
const textOf = (m: Message): string => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
const timeOf = (ts: number): string => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const snip = (t: string, n: number = REWIND.quoteChars): string => (t.length > n ? `${t.slice(0, n).trimEnd()}…` : t);

/** The latest prompts of a chat, newest first (queued ones and tool results are not prompts). */
export function recentPrompts(messages: readonly Message[], limit: number = REWIND.recentPrompts): Message[] {
  return messages.filter((m) => m.role === 'user' && !m.queued && !m.parts.some((p) => p.type === 'tool_result') && (textOf(m) || m.parts.some((p) => p.type === 'image'))).slice(-limit).reverse();
}

/**
 * ticket 227: Rewind. A small panel next to the prompt (or above the message box when opened by /rewind or Esc Esc): which
 * prompt (a list, when not chosen yet), then what to restore. The safe choice (conversation only, which touches no files)
 * is the default; the file restore starts with a dry run listing what would change. Esc / Never mind close it and
 * return to the message box. Nothing is deleted: a conversation rewind starts a new chat and keeps this one.
 */
export function RewindPanel({ sessionId, boundary }: { sessionId: string; boundary: RefObject<HTMLElement | null> }) {
  const open = useRewind((s) => s.sessionId === sessionId);
  const messageId = useRewind((s) => s.messageId);
  if (!open) return null;
  return <PanelBody sessionId={sessionId} messageId={messageId} boundary={boundary} />;
}

function PanelBody({ sessionId, messageId, boundary }: { sessionId: string; messageId: string | null; boundary: RefObject<HTMLElement | null> }) {
  const actions = useActions();
  const close = useRewind((s) => s.close);
  const done = () => { close(); actions.focusComposer(); };
  // Anchor: just under the prompt row (above it when there is no room); above the message box (the foot of the chat) when no row is in view (R2-08: above the message box slot, not over it).
  const foot = useRef<HTMLSpanElement>(null);
  const anchor = useMemo<RefObject<HTMLElement | null>>(() => ({
    get current() { return (messageId ? boundary.current?.querySelector<HTMLElement>(`[data-prompt-id="${CSS.escape(messageId)}"]`) : null) ?? boundary.current?.querySelector<HTMLElement>('[data-testid="composer-slot"]') ?? foot.current; },
  }), [boundary, messageId]);
  return (
    <>
      <span ref={foot} aria-hidden className="pointer-events-none absolute inset-x-0 bottom-2 h-0" />
      <Popover open onOpenChange={(o) => { if (!o) done(); }} anchorRef={anchor} label={C.panelTitle} side={messageId ? 'bottom' : 'top'} align="center" className="w-rewind-panel max-w-full p-3 type-ui">
        <div data-testid="rewind-panel" data-anchored={messageId ? 'prompt' : 'composer'}>
          {messageId ? <Detail sessionId={sessionId} messageId={messageId} done={done} /> : <Picker sessionId={sessionId} />}
        </div>
      </Popover>
    </>
  );
}

function Picker({ sessionId }: { sessionId: string }) {
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const pick = useRewind((s) => s.pick);
  const list = useMemo(() => recentPrompts(messages), [messages]);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  // Opening it is the press's own move; a later change of the list (a new message) is not.
  const opened = useRef(false);
  useEffect(() => {
    if (!opened.current) { opened.current = true; box.current?.focus({ preventScroll: true }); } else moveFocus(box.current);
  }, [active, list.length]);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(list.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter' && list[active]) { e.preventDefault(); pick(list[active]!.id); }
  };
  return (
    <div>
      <p className="mb-2 font-medium">Rewind to which prompt?</p>
      {list.length === 0 ? <p className="text-muted-foreground">No prompts to go back to yet.</p> : (
        <div ref={box} tabIndex={0} className="outline-none focus-ring" onKeyDown={onKey}>
          <Listbox id="rewind-prompts" label="Your recent prompts" className="max-h-composer-max overflow-y-auto" emptyText="No prompts to go back to yet."
            activeId={list[active]?.id ?? null} onActiveChange={(id) => { const i = list.findIndex((m) => m.id === id); if (i >= 0) setActive(i); }} onSelect={(id) => pick(id)}
            options={list.map((m) => ({ id: m.id, label: snip(plainChatText(textOf(m))) || 'Image', meta: timeOf(m.ts) }))} />
        </div>
      )}
      <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground"><Kbd keys="up" /><Kbd keys="down" /> choose <Kbd keys="enter" /> next <Kbd keys="esc" /> {C.cancel}</p>
    </div>
  );
}

interface Option { mode: RewindMode; label: string; detail: string; reason: string | null }
export function optionsOf(plan: RewindPlan): Option[] {
  const both = plan.code.available && plan.conversation.available;
  return [
    { mode: 'conversation', label: C.conversation, detail: C.conversationDetail, reason: plan.conversation.available ? null : plan.conversation.reason ?? null },
    { mode: 'code', label: C.code, detail: C.codeDetail, reason: plan.code.available ? null : plan.code.reason ?? null },
    { mode: 'both', label: C.both, detail: C.bothDetail, reason: both ? null : (plan.code.reason ?? plan.conversation.reason ?? null) },
  ];
}

function Detail({ sessionId, messageId, done }: { sessionId: string; messageId: string; done: () => void }) {
  const client = useClient();
  const actions = useActions();
  const close = useRewind((s) => s.close);
  const plan = useAsync(() => client.call('session.rewindPlan', { sessionId, messageId }), [sessionId, messageId]);
  // undefined = untouched: the safe default (conversation only, which touches no files) when it is available, else nothing.
  const [picked, setMode] = useState<RewindMode | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const p = plan.data;
  const options = p ? optionsOf(p) : [];
  const unavailable = p ? [p.conversation.available ? null : p.conversation.reason, p.code.available ? null : p.code.reason].filter((r): r is string => !!r) : [];
  const mode: RewindMode | null = picked !== undefined ? picked : options.some((o) => o.mode === 'conversation' && o.reason === null) ? 'conversation' : null;
  // A layout effect: the choice is focused in the same commit that shows it (a passive effect ran a tick later, so a key press
  // or a test could land between the first paint and the focus).
  useLayoutEffect(() => {
    if (p && !p.terminalFallback) moveFocus(group.current?.querySelector<HTMLElement>('[aria-checked="true"]:not([disabled])') ?? group.current?.querySelector<HTMLElement>('[role="radio"]:not([disabled])'));
  }, [p, mode === null]);
  const confirm = async () => {
    if (!mode || busy) return;
    setBusy(true);
    close();
    actions.focusComposer();
    await actions.rewindTo(sessionId, messageId, mode);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const enabled = options.filter((o) => o.reason === null);
    const at = enabled.findIndex((o) => o.mode === mode);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (enabled.length === 0) return;
      e.preventDefault();
      const next = enabled[(Math.max(at, 0) + (e.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length]!;
      setMode(next.mode);
      requestAnimationFrame(() => group.current?.querySelector<HTMLElement>(`[data-mode="${next.mode}"]`)?.focus({ preventScroll: true }));
    } else if (e.key === 'Enter' && (e.target as HTMLElement).closest('[data-kit="radio"], [role="radio"]')) {
      e.preventDefault();
      void confirm();
    }
  };
  if (plan.status === 'error') {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-error-foreground">{plan.error}</p>
        <div className="flex justify-end gap-2"><Button size="sm" variant="secondary" onClick={plan.retry}>Try again</Button><Button size="sm" variant="secondary" onClick={done}>{C.cancel}</Button></div>
      </div>
    );
  }
  if (!p) {
    return <div aria-busy className="flex flex-col gap-2"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-4 w-full" /><p className="text-xs text-muted-foreground">Checking what can be restored…</p></div>;
  }
  return (
    <div className="flex flex-col gap-3" onKeyDown={onKey}>
      <div>
        <p className="font-medium">{C.panelTitle}</p>
        <p data-testid="rewind-prompt" className="mt-0.5 line-clamp-2 text-muted-foreground wrap-anywhere">“{snip(plainChatText(p.prompt), REWIND.panelPromptChars) || 'Image'}” · {timeOf(p.promptAt)}</p>
      </div>
      {p.terminalFallback ? (
        <div className="flex flex-col gap-2">
          <p data-testid="rewind-fallback">{C.geminiUnavailable}</p>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="primary" onClick={() => { close(); void actions.openTerminal(sessionId); }}><SquareTerminal aria-hidden className="size-icon-sm" />{C.continueInTerminal}</Button>
            <Button size="sm" variant="secondary" onClick={done}>{C.cancel}</Button>
          </div>
        </div>
      ) : !options.some((o) => o.reason === null) ? (
        // ticket 1972: nothing to restore here: the reason once, then only what works (below).
        <>
          <p data-testid="rewind-no-code" className="text-xs text-muted-foreground">{[...new Set(unavailable)].join(' ')}</p>
          <div className="flex justify-end"><Button size="sm" variant="secondary" onClick={done}>{C.cancel}<Kbd keys="esc" /></Button></div>
        </>
      ) : (
        <>
          <div ref={group}>
            {/* ticket 1183 (UX-32): only what can be done is offered; why the rest cannot is said once, below. */}
            <RadioGroup label="What to restore">
              {options.filter((o) => o.reason === null).map((o) => (
                <Card key={o.mode} padded={false}>
                  <Radio data-mode={o.mode} checked={mode === o.mode} onChange={() => setMode(o.mode)}>
                    <span className="flex flex-col items-start">
                      <span className="font-medium">{o.label}</span>
                      <span className="text-xs text-muted-foreground">{o.detail}</span>
                    </span>
                  </Radio>
                </Card>
              ))}
            </RadioGroup>
          </div>
          {p.code.available ? <FilePreview code={p.code} /> : null}
          {unavailable.length > 0 ? <p data-testid="rewind-no-code" className="text-xs text-muted-foreground">{[...new Set(unavailable)].join(' ')}</p> : null}
          <p className="text-xs text-muted-foreground">{C.notTracked} {C.retention(p.retentionDays)}</p>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="secondary" onClick={done}>{C.cancel}<Kbd keys="esc" /></Button>
            <Button size="sm" variant={mode === 'conversation' ? 'primary' : 'danger'} disabled={!mode || busy} data-testid="rewind-confirm" onClick={() => void confirm()}>
              {mode ? options.find((o) => o.mode === mode)!.label : 'Choose what to restore'}{mode ? <Kbd keys="enter" tone="on-primary" /> : null}
            </Button>
          </div>
        </>
      )}
      {p.provider !== 'claude' ? <RestartHere sessionId={sessionId} messageId={messageId} prompt={p.prompt} onDone={close} /> : null}
      {/* ticket 625: turn snapshots work for every CLI (Settings ▸ Chats ▸ Beta features ▸ Turn snapshots). */}
      <SnapshotRestore sessionId={sessionId} messageId={messageId} />
    </div>
  );
}

/**
 * an agent that cannot go back in a conversation still gets a way back: a new chat on the same account from a summary of the
 * turns before this message, with the message itself in the box. Nothing is sent until Enter; this chat is kept. Files: the snapshot
 * restore below (any agent).
 */
function RestartHere({ sessionId, messageId, prompt, onDone }: { sessionId: string; messageId: string; prompt: string; onDone: () => void }) {
  const client = useClient();
  const actions = useActions();
  const store = useIdxStore();
  const session = useIdx((s) => s.sessions[sessionId]);
  const agy = useIdx((s) => isAntigravityAgent(s.profiles.find((x) => x.id === s.sessions[sessionId]?.profileId)));
  const [busy, setBusy] = useState(false);
  const cli = session ? chatCli(session.kind, agy) : null;
  if (!session || cli === null) return null;
  const go = async () => {
    setBusy(true);
    try {
      const ok = await startFork(client, actions, store, sessionId, session.profileId, session.model ?? null, { before: messageId, then: prompt });
      if (ok) onDone();
    } catch (e) { failToast(FAIL_TITLE.rewind, e); } finally { setBusy(false); }
  };
  return (
    <div data-testid="rewind-restart" className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground">{C.restartHereHelp(CLI_FEATURES.names[cli])}</p>
      <div className="flex justify-end"><Button size="sm" variant="secondary" loading={busy} onClick={() => void go()}>{C.restartHere}</Button></div>
    </div>
  );
}

function FilePreview({ code }: { code: RewindPlan['code'] }) {
  const shown = code.filesChanged.slice(0, REWIND.previewFiles);
  const more = code.filesChanged.length - shown.length;
  return (
    <div data-testid="rewind-preview" className="rounded-lg border border-well-border bg-well px-3 py-2 text-xs text-well-foreground">
      <p className="mb-1 font-medium">{C.previewTitle}{code.filesChanged.length > 0 ? ` · +${code.insertions} −${code.deletions}` : ''}</p>
      {code.filesChanged.length === 0 ? <p className="text-muted-foreground">{C.previewNone}</p> : (
        <ul className="flex flex-col gap-0.5 font-mono">
          {shown.map((f) => <li key={f} className="min-w-0"><Truncate text={f} /></li>)}
          {more > 0 ? <li className="text-muted-foreground">and {more} more</li> : null}
        </ul>
      )}
    </div>
  );
}
