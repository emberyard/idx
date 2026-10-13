import { OBSERVABILITY, type TimingName } from '#config';
import { create } from 'zustand';
import { preload } from '../host/preload';
import { toast } from '../ui';

/**
 * ticket 67 renderer side of observability: error reports to main (which redacts and stores them), the calm
 * "Something went wrong in X" notice, the Report dialog's open state and in-app timings. Never content: a report
 * carries the component label, the error's message and stack (both redacted by main), nothing a user typed.
 */

type Kind = 'boundary' | 'onerror' | 'unhandledRejection';

/** Browser noise that is not a failure (Chromium reports it through window.onerror). */
const BENIGN = /ResizeObserver loop|^Script error\.?$/;

export function reportError(component: string, kind: Kind, err: unknown): void {
  const e = err instanceof Error ? err : null;
  const message = e ? `${e.name && e.name !== 'Error' ? `${e.name}: ` : ''}${e.message}` : typeof err === 'string' ? err : `Non-error value (${err === null ? 'null' : typeof err})`;
  if (BENIGN.test(message)) return;
  preload().obs.report({
    component: component.slice(0, OBSERVABILITY.errors.componentMaxChars),
    kind,
    message: message.slice(0, OBSERVABILITY.errors.messageMaxChars),
    ...(e?.stack ? { stack: e.stack.slice(0, OBSERVABILITY.errors.stackMaxChars) } : {}),
  });
}

/** window.onerror / unhandledrejection → error records (silently: these are not always user-visible). */
export function installGlobalErrorHandlers(win: Window): () => void {
  const onError = (ev: ErrorEvent): void => { reportError('window', 'onerror', ev.error ?? ev.message); };
  const onRejection = (ev: PromiseRejectionEvent): void => { reportError('window', 'unhandledRejection', ev.reason); };
  win.addEventListener('error', onError);
  win.addEventListener('unhandledrejection', onRejection);
  return () => { win.removeEventListener('error', onError); win.removeEventListener('unhandledrejection', onRejection); };
}

// ---- Report dialog + notice ----

export const useReportDialog = create<{ open: boolean; setOpen(open: boolean): void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));
export const openReport = (): void => useReportDialog.getState().setOpen(true);

/** Where "Details" goes (Settings ▸ Diagnostics); set by the app once its actions exist. */
let openDiagnostics: () => void = () => undefined;
export function setOpenDiagnostics(fn: () => void): void { openDiagnostics = fn; }

/** The calm notice: what broke (in words), Details → Settings ▸ Diagnostics, Report… → the Report dialog. */
export function showFailureNotice(where: string, message?: string): void {
  const N = OBSERVABILITY.notice;
  toast({
    title: N.title(where),
    ...(message ? { description: message } : {}),
    tone: 'warning',
    action: { label: N.detailsLabel, onClick: () => openDiagnostics() },
    secondaryAction: { label: N.reportLabel, onClick: openReport },
  });
}

// ---- Timings ----

let recorder: ((name: TimingName, ms: number) => void) | null = null;
export function setTimingRecorder(fn: ((name: TimingName, ms: number) => void) | null): void { recorder = fn; }
export function recordTiming(name: TimingName, ms: number): void {
  if (Number.isFinite(ms) && ms >= 0) recorder?.(name, ms);
}

let switchStart: { sessionId: string; t: number } | null = null;
/** A chat row was chosen: its transcript's first paint ends the measurement (`chatSwitchPainted`). */
export function markChatSwitch(sessionId: string): void { switchStart = { sessionId, t: performance.now() }; }
export function chatSwitchPainted(sessionId: string): void {
  const s = switchStart;
  if (!s || s.sessionId !== sessionId) return;
  switchStart = null;
  requestAnimationFrame(() => { recordTiming('chatSwitch', performance.now() - s.t); });
}

// ---- Test probe (dev builds' live checks): arm a boundary to throw on its next render ----

export const useCrashProbe = create<{ armed: string | null; arm(label: string | null): void }>((set) => ({
  armed: null,
  arm: (armed) => set({ armed }),
}));
