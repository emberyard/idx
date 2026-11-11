import { REWIND } from '#config';
import { SquareTerminal } from 'lucide-react';
import { type KeyboardEvent, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { useAsync } from '../lib/useAsync';
import { useActions, useClient, useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { Button, Kbd, Skeleton, useOverlayRegistration } from '../ui';
import type { Message, RewindMode, RewindPlan } from '../host/rpc';
import { useRewind } from './rewindStore';
import { SnapshotRestore } from './SnapshotRestore';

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
  const root = useRef<HTMLDivElement>(null);
  useOverlayRegistration(true, root);
  const done = () => { close(); actions.focusComposer(); };
  // Anchor: just under the prompt row (above it when there is no room); above the message box when no row is in view.
  const [pos, setPos] = useState<{ top?: number; bottom?: number; maxHeight?: number } | null>(null);
  const place = (): void => {
    const host = boundary.current;
    const panel = root.current;
    if (!host || !panel) return;
    const row = messageId ? host.querySelector<HTMLElement>(`[data-prompt-id="${CSS.escape(messageId)}"]`) : null;
    const h = host.getBoundingClientRect();
    // ticket 1183 (UX-32): never taller than the window it sits in (it scrolls inside), so Restore / Never mind are always reachable.
    const maxHeight = Math.max(REWIND.panelMinHeightPx, Math.round(h.height - REWIND.panelEdgePx));
    const put = (next: { top?: number; bottom?: number }) => setPos((cur) => (cur && cur.top === next.top && cur.bottom === next.bottom && cur.maxHeight === maxHeight ? cur : { ...next, maxHeight }));
    if (!row) {
      // R2-08: above the message box, not over it.
      const slot = host.querySelector<HTMLElement>('[data-testid="composer-slot"]');
      put({ bottom: slot ? Math.max(8, Math.round(h.bottom - slot.getBoundingClientRect().top + 8)) : 8 });
      return;
    }
    const r = row.getBoundingClientRect();
    const need = Math.min(panel.offsetHeight, maxHeight) + 8;
    const below = r.bottom - h.top + 8;
    const top = below + need <= h.height ? below : Math.max(8, r.top - h.top - need);
    put({ top: Math.round(Math.min(top, Math.max(8, h.height - need))) });
  };
  useLayoutEffect(place);
  // The panel grows when the plan arrives (after this component last rendered): place it again then, so it never runs off the bottom.
  useEffect(() => {
    const panel = root.current;
    if (!panel || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => place());
    ro.observe(panel);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div ref={root} role="dialog" aria-label={C.panelTitle} data-testid="rewind-panel" data-anchored={messageId ? 'prompt' : 'composer'}
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); done(); } }}
      style={{ ...pos, visibility: pos ? 'visible' : 'hidden' }}
      className="absolute left-1/2 z-30 w-rewind-panel max-w-full -translate-x-1/2 overflow-y-auto rounded-lg border border-border bg-popover p-3 text-sm text-foreground shadow-menu">
      {messageId ? <Detail sessionId={sessionId} messageId={messageId} done={done} /> : <Picker sessionId={sessionId} />}
    </div>
  );
}

function Picker({ sessionId }: { sessionId: string }) {
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const pick = useRewind((s) => s.pick);
  const list = useMemo(() => recentPrompts(messages), [messages]);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLUListElement>(null);
  useEffect(() => { box.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus({ preventScroll: true }); }, [active]);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(list.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter' && list[active]) { e.preventDefault(); pick(list[active]!.id); }
  };
  return (
    <div onKeyDown={onKey}>
      <p className="mb-2 font-medium">Rewind to which prompt?</p>
      {list.length === 0 ? <p className="text-muted-foreground">No prompts to go back to yet.</p> : (
        <ul ref={box} role="listbox" aria-label="Your recent prompts" className="flex max-h-composer-max flex-col gap-0.5 overflow-y-auto">
          {list.map((m, i) => (
            <li key={m.id} role="option" aria-selected={i === active} tabIndex={i === active ? 0 : -1} onClick={() => pick(m.id)} onMouseEnter={() => setActive(i)}
              className={cn('flex min-h-control items-center gap-3 rounded-lg px-2 outline-none transition-quick', i === active ? 'bg-hover text-foreground' : 'state-fill')}>
              <span className="min-w-0 flex-1 truncate">{snip(textOf(m)) || 'Image'}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{timeOf(m.ts)}</span>
            </li>
          ))}
        </ul>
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
    if (p && !p.terminalFallback) (group.current?.querySelector<HTMLElement>('[aria-checked="true"]:not([disabled])') ?? group.current?.querySelector<HTMLElement>('[role="radio"]:not([disabled])'))?.focus({ preventScroll: true });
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
    } else if (e.key === 'Enter' && (e.target as HTMLElement).getAttribute('role') === 'radio') {
      e.preventDefault();
      void confirm();
    }
  };
  if (plan.status === 'error') {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-error-foreground">{plan.error}</p>
        <div className="flex justify-end gap-2"><Button size="sm" variant="outline" onClick={plan.retry}>Try again</Button><Button size="sm" variant="secondary" onClick={done}>{C.cancel}</Button></div>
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
        <p data-testid="rewind-prompt" className="mt-0.5 line-clamp-2 text-muted-foreground wrap-anywhere">“{snip(p.prompt, REWIND.panelPromptChars) || 'Image'}” · {timeOf(p.promptAt)}</p>
      </div>
      {p.terminalFallback ? (
        <div className="flex flex-col gap-2">
          <p data-testid="rewind-fallback">{C.geminiUnavailable}</p>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="primary" onClick={() => { close(); void actions.openTerminal(sessionId); }}><SquareTerminal aria-hidden className="size-icon-sm" />{C.continueInTerminal}</Button>
            <Button size="sm" variant="outline" onClick={done}>{C.cancel}</Button>
          </div>
        </div>
      ) : (
        <>
          <div ref={group} role="radiogroup" aria-label="What to restore" className="flex flex-col gap-1">
            {/* ticket 1183 (UX-32): only what can be done is offered; why the rest cannot is said once, below. */}
            {options.filter((o) => o.reason === null).map((o) => (
              <button key={o.mode} type="button" role="radio" data-mode={o.mode} aria-checked={mode === o.mode} disabled={o.reason !== null}
                tabIndex={mode === o.mode ? 0 : -1} onClick={() => setMode(o.mode)}
                className={cn('flex flex-col items-start rounded-lg border px-3 py-2 text-left outline-none transition-quick focus-ring',
                  mode === o.mode ? 'border-ring bg-hover' : 'border-border state-fill', o.reason !== null && 'cursor-not-allowed text-muted-foreground hover:bg-transparent')}>
                <span className="font-medium">{o.label}</span>
                <span className="text-xs text-muted-foreground">{o.detail}</span>
              </button>
            ))}
          </div>
          {p.code.available ? <FilePreview code={p.code} /> : null}
          {unavailable.length > 0 ? <p data-testid="rewind-no-code" className="text-xs text-muted-foreground">{[...new Set(unavailable)].join(' ')}</p> : null}
          <p className="text-xs text-muted-foreground">{C.notTracked} {C.retention(p.retentionDays)}</p>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={done}>{C.cancel}<Kbd keys="esc" /></Button>
            <Button size="sm" variant={mode === 'conversation' ? 'primary' : 'destructive'} disabled={!mode || busy} data-testid="rewind-confirm" onClick={() => void confirm()}>
              {mode ? options.find((o) => o.mode === mode)!.label : 'Choose what to restore'}{mode ? <Kbd keys="enter" tone="on-primary" /> : null}
            </Button>
          </div>
        </>
      )}
      {/* ticket 625: turn snapshots work for every CLI (Settings ▸ Labs ▸ Turn snapshots). */}
      <SnapshotRestore sessionId={sessionId} messageId={messageId} />
    </div>
  );
}

function FilePreview({ code }: { code: RewindPlan['code'] }) {
  const shown = code.filesChanged.slice(0, REWIND.previewFiles);
  const more = code.filesChanged.length - shown.length;
  return (
    <div data-testid="rewind-preview" className="rounded-lg bg-well px-3 py-2 text-xs text-well-foreground">
      <p className="mb-1 font-medium">{C.previewTitle}{code.filesChanged.length > 0 ? ` · +${code.insertions} −${code.deletions}` : ''}</p>
      {code.filesChanged.length === 0 ? <p className="text-muted-foreground">{C.previewNone}</p> : (
        <ul className="flex flex-col gap-0.5 font-mono">
          {shown.map((f) => <li key={f} className="truncate" title={f}>{f}</li>)}
          {more > 0 ? <li className="text-muted-foreground">and {more} more</li> : null}
        </ul>
      )}
    </div>
  );
}
