import { useOverlayStore } from './overlay';
import { useToastSession } from './toastSession';
import { tuned } from '../theme/prefs';
import { useWindowSize } from '../lib/useWindowSize';
import { RENDERER } from '#config';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { size } from '@idx/tokens';
import { X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { cn } from '../lib/cn';
import { needsPlainWords, plainError, plainText } from '../lib/plainError';
import { copyText } from '../lib/clipboard';
import { START_FAILURE } from '@idx/protocol/config-start-failure';
import { uid } from '../lib/uid';
import { Button, IconButton } from './Button';
import { DropdownMenu } from './DropdownMenu';
import { StatusGlyph } from './StatusGlyph';
import { exitMs } from './presence';
import { ErrorIcon, MoreIcon, WarnIcon } from './icons';

export interface ToastInput {
  title: string;
  description?: string;
  /**
   * ticket 1172 meaning map: `success` green + check, `error` red + circle-alert, `attn` amber + the Needs-you triangle (work cannot continue until the person
   * acts), `warning` a warning that needs no action: ink + triangle-alert (never amber), `neutral` ink + info (never blue).
   */
  tone?: 'neutral' | 'success' | 'warning' | 'attn' | 'error';
  action?: { label: string; onClick: () => void };
  /** ticket 67: a second, quieter action (e.g. "Report…" next to "Details"). */
  secondaryAction?: { label: string; onClick: () => void };
  /** ticket 174: stay this long (ms) instead of `RENDERER.toastDurationMs`. */
  durationMs?: number;
  /** ticket 183: 'bottom' = a calm tip near the bottom edge (shortcut hints); default is the top-right stack. */
  placement?: 'top' | 'bottom';
  /** ticket 1190: one quiet line (no icon, no stacked buttons). */
  line?: boolean;
  /** A small overflow menu, used by shortcut hints for "Turn off all hints". */
  menu?: readonly { label: string; onClick: () => void }[];
  /** ticket 1164: marks an Undo toast (its action takes the thing back); only the contract variant changes, never the timing. */
  undo?: boolean;
  /** R3-12: a toast about one chat is hidden while another chat is open. */
  sessionId?: string;
}
interface ToastItem extends ToastInput { id: string; /** Playing its exit (ticket 61) before it is removed. */ leaving?: boolean }

/** ticket 388: toasts being hovered or focused are held; one whose time ran out meanwhile is waiting in `expired`. */
const held = new Set<string>();
const expired = new Set<string>();
/** Lifetime timers, separate from the short resume timer so clearing one does not cancel the other. */
const lifeTimers = new Map<string, number>();
const resumeTimers = new Map<string, number>();

function dropTimers(id: string): void {
  const life = lifeTimers.get(id);
  if (life !== undefined) window.clearTimeout(life);
  lifeTimers.delete(id);
  const resume = resumeTimers.get(id);
  if (resume !== undefined) window.clearTimeout(resume);
  resumeTimers.delete(id);
  held.delete(id);
  expired.delete(id);
}

export const useToasts = create<{ items: ToastItem[]; push(t: ToastInput): string; dismiss(id: string): void; hold(id: string, on: boolean): void }>((set, get) => ({
  items: [],
  hold(id, on) {
    if (on) {
      held.add(id);
      const resume = resumeTimers.get(id);
      if (resume !== undefined) {
        window.clearTimeout(resume);
        resumeTimers.delete(id);
        expired.add(id);
      }
      return;
    }
    held.delete(id);
    if (expired.delete(id)) {
      const timer = window.setTimeout(() => {
        resumeTimers.delete(id);
        get().dismiss(id);
      }, RENDERER.toastResumeMs);
      resumeTimers.set(id, timer);
    }
  },
  push(input) {
    // ticket 1350: a toast never shows raw error text (a stack, an error code, JSON, a path inside the app): its title says what failed, the body the next step.
    // ticket 2017: a failure of a known kind gets its own sentence. The body only: a title can hold a chat's own name. What was said stays in the console.
    const said = input.description;
    const reword = said !== undefined && needsPlainWords(said);
    if (reword) console.warn('shown in plain words:', said);
    // The program's own words are never lost: a reworded toast with a button to spare offers to copy them.
    const t = reword ? { ...input, description: plainText(said), secondaryAction: input.secondaryAction ?? { label: START_FAILURE.copy.copyDetails, onClick: () => void copyText(said, 'Details') } } : input;
    const id = uid('toast');
    const place = t.placement ?? 'top';
    const dropped = new Set<string>();
    // A repeat of what is already showing replaces it (and restarts its time) instead of stacking another card.
    const rest = get().items.filter((i) => {
      const same = i.title === t.title && i.description === t.description && (i.placement ?? 'top') === place && !i.leaving;
      if (same) dropped.add(i.id);
      return !same;
    });
    // ticket 1834: a toast scoped to a chat that is not on screen takes no slot (it shows again with its chat).
    const scope = useToastSession.getState();
    const shown = (i: ToastItem): boolean => !scope.present || i.sessionId === undefined || i.sessionId === scope.id;
    const sticky = (i: ToastItem): boolean => i.tone === 'error' && i.durationMs === undefined;
    let items = [...rest, { ...t, id }];
    // Sticky errors are capped: the oldest one goes when one more arrives, so they cannot fill the stack.
    if (sticky({ ...t, id })) {
      const olds = items.filter((i) => i.id !== id && sticky(i) && (i.placement ?? 'top') === place && !i.leaving);
      for (let n = olds.length + 1 - RENDERER.toastErrorSticky, k = 0; n > 0; n--, k++) { dropped.add(olds[k]!.id); items = items.filter((i) => i.id !== olds[k]!.id); }
    }
    // Over the cap, evict by priority: plain notices (oldest first), then older errors. Attention, warning and undo toasts are never evicted for an error.
    const rank = (i: ToastItem): number => (i.tone === 'attn' || i.tone === 'warning' || i.undo ? 2 : i.tone === 'error' ? 1 : 0);
    const incomingRank = rank({ ...t, id });
    for (;;) {
      const mine = items.filter((i) => (i.placement ?? 'top') === place && shown(i) && i.id !== id);
      if (mine.length + 1 <= tuned('toastMax')) break;
      const pick = [...mine].sort((x, y) => rank(x) - rank(y) || Number(Boolean(x.action || x.secondaryAction)) - Number(Boolean(y.action || y.secondaryAction)))[0];
      if (!pick || (incomingRank === 1 && rank(pick) === 2)) break;
      dropped.add(pick.id);
      items = items.filter((i) => i.id !== pick.id);
    }
    for (const gone of dropped) dropTimers(gone);
    set({ items });
    // ticket 1834: an error toast stays until it is closed (it used to fade after 15 s, before the person could open it); only an explicit `durationMs` shortens one.
    if (t.tone === 'error' && t.durationMs === undefined) return id;
    const duration = t.durationMs ?? tuned('toastMs');
    const timer = window.setTimeout(() => {
      lifeTimers.delete(id);
      if (held.has(id)) expired.add(id);
      else get().dismiss(id);
    }, duration);
    lifeTimers.set(id, timer);
    return id;
  },
  dismiss(id) {
    dropTimers(id);
    const ms = exitMs();
    const drop = () => set({ items: get().items.filter((i) => i.id !== id) });
    if (ms <= 0) { drop(); return; }
    set({ items: get().items.map((i) => (i.id === id ? { ...i, leaving: true } : i)) });
    window.setTimeout(drop, ms);
  },
}));
/** ticket 1834: a chat went away (archived): its toasts go with it. */
export const dismissSessionToasts = (sessionId: string): void => {
  const { items, dismiss } = useToasts.getState();
  for (const i of items) if (i.sessionId === sessionId) dismiss(i.id);
};
export const toast = (t: ToastInput): string => useToasts.getState().push(t);

/** ticket 2017: a failed action: the title names what failed, the body says why in plain words, and reworded program text can be copied. */
export function failToast(title: string, e: unknown, rest?: Pick<ToastInput, 'sessionId'>): void {
  const raw = e instanceof Error ? e.message : String(e ?? '');
  const said = plainError(e);
  const reworded = raw.trim() !== '' && said !== raw;
  if (reworded) console.warn('shown in plain words:', raw);
  toast({ ...rest, title, description: said, tone: 'error', ...(reworded ? { secondaryAction: { label: START_FAILURE.copy.copyDetails, onClick: () => void copyText(raw, 'Details') } } : {}) });
}

/** ticket 1164: the contract's variants. A toast with an Undo action is `undo` (the phones draw it with the same 5 s window); every non-error tone is `info`. */
export const TOAST_VARIANTS = ['info', 'undo', 'error'] as const;
/** The lead word a screen reader hears before the title, so the tone is never colour alone. */
const LEAD = { neutral: '', success: 'Done. ', warning: 'Warning. ', attn: 'Needs you. ', error: 'Error. ' } as const;

/** Skip the lead when the title already starts with that word, so a reader does not hear it twice. */
export function toastLead(tone: keyof typeof LEAD, title: string): string {
  const lead = LEAD[tone];
  if (!lead) return '';
  const word = lead.trim().replace(/\.$/, '');
  return title === word || title.startsWith(`${word} `) || title.startsWith(`${word}.`) ? '' : lead;
}

/** The box's distance from the window's bottom and right edges and its width; `edge` is the chat column's own right edge, `beside` the free width between the box and it. */
interface AboveComposer { bottom: number; right: number; width: number; edge: number; beside: number }

/**
 * ticket 218: a calm tip never sits on the composer's Send / Attach row (it did in short windows, where the bottom-right
 * corner IS that row). While one shows, it floats just above the chat's composer, right-aligned with it; with no
 * composer on screen it stays in the corner. Measured on show, on resize and when the composer grows.
 */
function useAboveComposer(active: boolean): AboveComposer | null {
  const [pos, set] = useState<AboveComposer | null>(null);
  useLayoutEffect(() => {
    const find = () => document.querySelector<HTMLElement>('[data-testid=composer-slot]');
    const first = active ? find() : null;
    if (!first) { set(null); return undefined; }
    const measure = () => {
      // Looked up each time: a toast outlives a change of screen, and a box that has gone measures 0 (the stack then stood outside the window).
      const slot = first.isConnected ? first : find();
      if (!slot) { set(null); return; }
      const r = slot.getBoundingClientRect();
      // The box sits inside its own column (centred, with the gutter as padding): align to the box, not to the slot's edge.
      const column = slot.firstElementChild ?? slot;
      const c = column.getBoundingClientRect();
      const cs = getComputedStyle(column);
      const padL = Number.parseFloat(cs.paddingLeft) || 0;
      const padR = Number.parseFloat(cs.paddingRight) || 0;
      const boxRight = c.right - padR;
      const next = { bottom: Math.round(window.innerHeight - r.top), right: Math.max(0, Math.round(window.innerWidth - boxRight)), width: Math.round(c.width - padL - padR), edge: Math.max(0, Math.round(window.innerWidth - r.right)), beside: Math.floor(r.right - boxRight) };
      set((prev) => (prev && prev.bottom === next.bottom && prev.right === next.right && prev.width === next.width && prev.edge === next.edge && prev.beside === next.beside ? prev : next));
    };
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(first);
    window.addEventListener('resize', measure);
    // ticket 492: the slot can MOVE without changing size (a splitter drag at its End, the sidebar toggling), which neither
    // event reports, and the tip then sat over the composer. A tip lives a few seconds, so re-measure every frame.
    let raf = 0;
    const tick = () => { measure(); raf = window.requestAnimationFrame(tick); };
    raf = window.requestAnimationFrame(tick);
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure); window.cancelAnimationFrame(raf); };
  }, [active]);
  return pos;
}

/** ticket 631: a tip's distance from the window's right edge: the composer's, but never less than the native page's left edge (plus a gap). */
export function tipRight(composerRight: number, nativeLeft: number | null, innerWidth: number = window.innerWidth, gap: number = Number.parseFloat(size.spacing) * 3): number {
  return nativeLeft === null ? composerRight : Math.max(composerRight, Math.round(innerWidth - nativeLeft + gap));
}

/** ticket 387: the top-right stack ends above the chat's composer (Send / Attach), however tall the stack or short the window. */
function useClearOfComposer(ref: React.RefObject<HTMLElement | null>, count: number): number | null {
  const [max, set] = useState<number | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const slot = document.querySelector<HTMLElement>('[data-testid=composer-slot]');
      const el = ref.current;
      if (!slot || !el) { set(null); return; }
      const next = Math.max(0, Math.round(slot.getBoundingClientRect().top - el.getBoundingClientRect().top - 8));
      set((prev) => (prev === next ? prev : next));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [ref, count]);
  return max;
}

/**
 * The sidebar's passive tip slot (`data-hint-slot`). ticket 1207: the sidebar registers it (ref callback), so a tip that arrived while the
 * sidebar was hidden shows as soon as the sidebar comes back (looking it up only when the toast list changed left it undrawn).
 */
export const useHintSlotStore = create<{ el: HTMLElement | null; set(el: HTMLElement | null): void }>((set) => ({
  el: null,
  set: (el) => set((s) => (s.el === el ? s : { el })),
}));
function useHintSlot(): HTMLElement | null {
  return useHintSlotStore((s) => s.el);
}

/** ticket 1655: how many toasts a window of this height shows at once (the rest wait): a 480 px window shows one, a tall one `toastMax`. */
export function toastsVisibleFor(height: number): number {
  const fit = Math.floor((height - RENDERER.toastRoomPx) / RENDERER.toastEachPx);
  return Math.max(1, Math.min(tuned('toastMax'), fit));
}

export function ToastViewport() {
  const winHeight = useWindowSize().height;
  // Outside IdxProvider (the crash notice) there is no open chat, so every toast shows. Inside, a toast stays with its chat.
  const scope = useToastSession();
  const items = useToasts((s) => s.items).filter((t) => !scope.present || t.sessionId === undefined || t.sessionId === scope.id);
  const dismiss = useToasts((s) => s.dismiss);
  const hold = useToasts((s) => s.hold);
  // A shortcut tip (a one-line bottom toast) is passive: it sits in the sidebar's footer slot, in the flow, and never floats over the composer or the chat.
  // With the sidebar hidden there is no slot and the tip is simply not drawn; it still counts and expires.
  const hintSlot = useHintSlot();
  const isTip = (t: ToastItem): boolean => t.placement === 'bottom' && Boolean(t.line);
  const tips = items.filter(isTip);
  const bottomItems = items.filter((t) => t.placement === 'bottom' && !isTip(t));
  const aboveComposer = useAboveComposer(bottomItems.length > 0);
  // A native browser page draws over any HTML: while one is on screen, toasts sit just left of it.
  const nativeLeft = useOverlayStore((s) => s.nativeLeft);
  const topRef = useRef<HTMLDivElement>(null);
  const topItems = items.filter((t) => t.placement !== 'bottom');
  const topMax = useClearOfComposer(topRef, topItems.length);
  // ticket 1183 (R2-45): the default stack covered the user's bubble at the top of the transcript. With a composer on screen it now floats just above it (bottom
  // right, like a tip); the transcript above is the thing you read, the strip above the message box is the thing you do not. With none (Settings, Inbox) it stays top right.
  const defaultAbove = useAboveComposer(topItems.length > 0);
  const style = nativeLeft !== null ? { right: `calc(100vw - ${nativeLeft}px + var(--spacing) * 3)` } : undefined;
  // ticket 1655 (audit 8): in a short window a toast never sits at the top (over the chat, the New chat heading or the Activity filters): it takes the bottom corner.
  // A docked composer keeps its own rule (just above it); a centred one (New chat) has the heading above it, so the corner it is.
  const composerSlot = typeof document !== 'undefined' ? document.querySelector<HTMLElement>('[data-testid=composer-slot]') : null;
  const centredComposer = composerSlot?.closest('[data-placement="center"]') != null;
  const shortCorner = winHeight < RENDERER.shortWindowPx && (!defaultAbove || centredComposer);
  // Under a centred composer the corner stops below it (a taller toast is clipped, never laid over Send).
  const belowComposer = centredComposer && composerSlot ? Math.round(composerSlot.getBoundingClientRect().bottom) : 0;
  // ticket 1899: with room beside the box (beside a centred column) the stack takes the chat's bottom right corner:
  // it covers neither the text nor the box. The room is measured, so an open side panel is never covered.
  const gap = Number.parseFloat(size.spacing) * 3;
  const besideRoom = defaultAbove ? defaultAbove.beside - 2 * gap : 0;
  const topStyle = defaultAbove && besideRoom >= CALM_SCREEN.toastBesideMinPx
    ? { top: 'auto', bottom: 'calc(var(--spacing) * 3)', right: tipRight(defaultAbove.edge + gap, nativeLeft), maxWidth: besideRoom, maxHeight: 'calc(100vh - var(--idx-size-topbar) - var(--spacing) * 6)' }
    : shortCorner
    ? { ...style, top: 'auto', bottom: 'calc(var(--spacing) * 3)', ...(belowComposer > 0 ? { maxHeight: `calc(100vh - ${belowComposer}px - var(--spacing) * 4)` } : {}) }
    : defaultAbove
    ? { top: 'auto', bottom: `calc(${defaultAbove.bottom}px + var(--spacing) * 2)`, right: tipRight(defaultAbove.right, nativeLeft), maxWidth: defaultAbove.width > 0 ? defaultAbove.width : undefined, maxHeight: `calc(100vh - ${defaultAbove.bottom}px - var(--idx-size-topbar) - var(--spacing) * 4)` }
    : topMax === null ? style : { ...style, maxHeight: topMax };
  // Newest first in the top stack, newest last in the bottom one: either way the newest ones stay on screen.
  const room = toastsVisibleFor(winHeight);
  const view = (list: ToastItem[], newestFirst = true) => (list.length > room ? (newestFirst ? list.slice(0, room) : list.slice(list.length - room)) : list).map((t) => <ToastCard key={t.id} t={t} onDismiss={dismiss} onHold={hold} />);
  return (
    <>
      {/* Clear of the window edge and of the header row below the top bar. */}
      {/* Each card is its own live region (role=alert / role=status). A live wrapper would speak the whole stack again whenever one card arrived. */}
      <div ref={topRef} data-toast-region="top" data-above-composer={defaultAbove ? '' : undefined} style={topStyle}
        className="pointer-events-none fixed right-3 top-[calc(var(--idx-size-topbar)+var(--idx-size-row-slim))] layer-toast mt-3 flex w-toast flex-col gap-2 overflow-hidden">
        {view([...topItems].reverse())}
      </div>
      <div data-toast-region="bottom" className="pointer-events-none fixed bottom-3 right-3 layer-toast flex w-toast flex-col gap-2"
        // ticket 617: above the composer even while a native browser page is open (the composer sits left of it), so a tip never covers it.
        // ticket 631: and never under the native page itself (it draws over any HTML): `right` is clamped to the page's left edge.
        style={aboveComposer ? { bottom: `calc(${aboveComposer.bottom}px + var(--spacing) * 2)`, right: tipRight(aboveComposer.right, nativeLeft), maxWidth: aboveComposer.width > 0 ? aboveComposer.width : undefined } : style}>
        {view(bottomItems, false)}
      </div>
      {hintSlot ? createPortal(tips.map((t) => <ToastCard key={t.id} t={t} onDismiss={dismiss} onHold={hold} inline />), hintSlot) : null}
    </>
  );
}

function ToastMark({ tone }: { tone: NonNullable<ToastInput['tone']> }) {
  if (tone === 'error') return <ErrorIcon aria-hidden data-toast-mark="error" className="size-icon shrink-0 text-danger-text" />;
  if (tone === 'attn') return <span data-toast-mark="attn" className="inline-flex shrink-0"><StatusGlyph kind="answer" label="Needs you" /></span>;
  if (tone === 'warning') return <WarnIcon aria-hidden data-toast-mark="warning" className="size-icon shrink-0 text-foreground" />;
  return null;
}

function ToastCard({ t, onDismiss, onHold, inline = false }: { t: ToastItem; onDismiss: (id: string) => void; onHold: (id: string, on: boolean) => void; inline?: boolean }) {
  const tone = t.tone ?? 'neutral';
  const lead = toastLead(tone, t.title);
  const single = Boolean(t.line) || (!t.description && !t.action && !t.secondaryAction);
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} aria-atomic="true" data-kit="toast" data-variant={tone === 'error' ? 'error' : t.undo ? 'undo' : 'info'} data-closing={t.leaving || undefined}
      onMouseEnter={() => onHold(t.id, true)} onMouseLeave={() => onHold(t.id, false)} onFocus={() => onHold(t.id, true)} onBlur={() => onHold(t.id, false)}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onDismiss(t.id); } }}
      data-inline={inline || undefined}
      className={cn('pointer-events-auto flex rounded-lg border border-border bg-card', inline ? 'mb-1' : 'animate-toast-in shadow-menu data-[closing]:pointer-events-none data-[closing]:animate-toast-out', single ? 'items-center gap-2 px-3 py-1.5' : 'items-start gap-2.5 p-3')}>
      {/* Neutral and success stay as words. Needs you keeps its triangle. A warning keeps an ink triangle. An error keeps the alert. */}
      {!t.line ? <ToastMark tone={tone} /> : null}
      <div className={cn('min-w-0 flex-1', t.line && !inline && 'truncate')}>
        <p className={cn('wrap-anywhere', inline ? 'text-xs' : 'text-sm', t.line && !inline && 'truncate')}>{lead ? <span className="sr-only">{lead}</span> : null}{t.title}</p>
        {t.description ? <p className="wrap-anywhere text-xs text-muted-foreground">{t.description}</p> : null}
        {t.action || t.secondaryAction ? (
          // ticket 631: the actions wrap in a narrow card instead of running past its edge (a clipped "Turn off all hints").
          <div data-toast-actions className="mt-2 flex flex-wrap gap-2">
            {t.action ? (
              <Button size="xs" variant="outline" onClick={() => { t.action?.onClick(); onDismiss(t.id); }}>{t.action.label}</Button>
            ) : null}
            {t.secondaryAction ? (
              <Button size="xs" variant="ghost" onClick={() => { t.secondaryAction?.onClick(); onDismiss(t.id); }}>{t.secondaryAction.label}</Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {t.menu && t.menu.length > 0 ? (
        <DropdownMenu label="Hint options" side="top" align="end"
          entries={t.menu.map((item) => ({ kind: 'item' as const, id: item.label, label: item.label, onSelect: () => { item.onClick(); onDismiss(t.id); } }))}
          trigger={(p) => <IconButton {...p} label="Hint options" size="xs" variant="ghost-muted"><MoreIcon /></IconButton>} />
      ) : null}
      <IconButton label="Dismiss" size="xs" variant="ghost-muted" onClick={() => onDismiss(t.id)}><X /></IconButton>
    </div>
  );
}
