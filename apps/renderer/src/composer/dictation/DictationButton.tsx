import { PRODUCT_NAME, shortcutInfo } from '#config';
import { DICTATION, VOICE_NOTES, voiceClock } from '@idx/protocol/config-voice';
import { Check, CircleAlert, Mic, X } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { preload } from '../../host/preload';
import { formatShortcut, uiPlatform } from '../../lib/format';
import { cn } from '../../lib/cn';
import { matchShortcut } from '../../keys/shortcuts';
import { useActionsOr, useClient } from '../../store/context';
import { Button, IconButton, Loader, Tooltip } from '../../ui';
import { DictationController, IDLE, type DictationDeps, type DictationState, type MicPermission } from './controller';
import { openMicRecorder, transcribeOnHost } from './recorder';
import { refreshVoiceStatus, useDictationPreview, useVoiceStatus } from './status';

const C = DICTATION.copy;
const KEYS = (): string => shortcutInfo(DICTATION.shortcutId).keys[0] ?? '';

async function micPermission(): Promise<MicPermission> {
  try {
    const list = await preload().permissions.list();
    return (list.find((p) => p.id === 'microphone')?.status as MicPermission | undefined) ?? 'unknown';
  } catch { return 'unknown'; }
}
async function askMic(): Promise<MicPermission> {
  try { return ((await preload().permissions.grant('microphone')).status as MicPermission) ?? 'unknown'; } catch { return 'unknown'; }
}

let shared: Partial<DictationDeps> | null = null;
/** Tests and the screen lab: a fake microphone / Mac for every mic (a `deps` prop still wins). */
export function setDictationDeps(d: Partial<DictationDeps> | null): void { shared = d; }

export interface DictationButtonProps {
  /** The box the text goes into (at its caret, replacing a selection). */
  box: RefObject<HTMLTextAreaElement | null>;
  /** Puts the new text in the box; the caret goes to `caret` and focus back to the box. The text is never sent from here. */
  onText(text: string, caret: number): void;
  /** Runs before the box is read: it must hold the person's draft by then (history search shows a query instead). */
  ready?: (() => void) | undefined;
  disabled?: boolean | undefined;
  /** Test seam: replaces the microphone, the permission check and the Mac. */
  deps?: Partial<DictationDeps> | undefined;
  className?: string | undefined;
}

/**
 * The mic in a message box: idle → recording (clock, level, Esc cancels, ↵ or a click stops) → turning into text (cancellable) → the
 * text lands at the caret for review. Every state lives in the same 28-high slot left of Send, so the box never changes size.
 */
export const DictationButton = memo(function DictationButton({ box, onText, ready, disabled, deps, className }: DictationButtonProps) {
  const client = useClient();
  const actions = useActionsOr();
  const [wanted, setWanted] = useState(false);
  const status = useVoiceStatus(client, true);
  const preview = useDictationPreview((s) => s.state);
  const [live, setLive] = useState('');
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const depsRef = useRef(deps);
  depsRef.current = deps ?? shared ?? undefined;

  const ctl = useMemo(() => new DictationController({
    permission: () => (depsRef.current?.permission ?? micPermission)(),
    askPermission: () => (depsRef.current?.askPermission ?? askMic)(),
    open: () => (depsRef.current?.open ?? openMicRecorder)(),
    transcribe: (rec, signal) => (depsRef.current?.transcribe ?? ((r, s) => transcribeOnHost(client, r, s, navigator.language)))(rec, signal),
    now: () => (depsRef.current?.now ?? (() => performance.now()))(),
    every: (ms, f) => (depsRef.current?.every ?? ((m, g) => { const t = window.setInterval(g, m); return () => window.clearInterval(t); }))(ms, f),
    after: (ms, f) => (depsRef.current?.after ?? ((m, g) => { const t = window.setTimeout(g, m); return () => window.clearTimeout(t); }))(ms, f),
    announce: (t) => setLive(t),
  }, {
    read: () => { readyRef.current?.(); const el = box.current; return el ? { value: el.value, start: el.selectionStart, end: el.selectionEnd } : null; },
    write: (text, caret) => onTextRef.current(text, caret),
  }, PRODUCT_NAME), [box, client]);
  useEffect(() => () => ctl.dispose(), [ctl]);

  const real = useSyncExternalStore((f) => ctl.subscribe(f), () => ctl.get());
  const state: DictationState = preview ?? real;
  const phase = state.phase;
  const keys = formatShortcut(KEYS());

  // After a dictation the engine may have changed (a key saved, the Labs switch moved): read it again.
  useEffect(() => { if (phase === 'done' || phase === 'error') refreshVoiceStatus(client, true); }, [phase, client]);
  useEffect(() => { if (phase !== 'idle') setWanted(true); }, [phase]);

  // The shortcut in the box starts and stops; while recording or turning into text, Esc cancels and ↵ stops (and never sends).
  useEffect(() => {
    if (preview) return;
    const el = box.current;
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      if (!matchShortcut(e, KEYS(), uiPlatform())) return;
      e.preventDefault();
      ctl.toggle();
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [box, ctl, preview]);
  useEffect(() => {
    if (preview || (phase !== 'recording' && phase !== 'working' && phase !== 'starting')) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ctl.cancel(); box.current?.focus(); return; }
      const plainEnter = e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey;
      if (plainEnter) { e.preventDefault(); e.stopPropagation(); if (phase === 'recording') void ctl.stop(false); }
      else if (phase === 'recording' && matchShortcut(e, KEYS(), uiPlatform())) { e.preventDefault(); e.stopPropagation(); void ctl.stop(false); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [phase, ctl, box, preview]);

  const where = !status ? C.whereUnknown : !status.ready ? C.notReady : status.engine === 'assemblyai' ? C.whereCloud : C.whereLocal;
  const recording = phase === 'recording';
  const working = phase === 'working' || phase === 'starting';
  const label = recording ? C.stop : C.label;
  const tip = recording ? C.stopHint(keys) : C.tooltip(keys, where);

  const fix = phase === 'error' ? fixFor(state.reason) : null;
  const runFix = () => {
    if (!fix) return;
    if (fix === 'privacy') { void preload().permissions.openPane('microphone').catch(() => undefined); return; }
    if (fix === 'settings') {
      if (phase === 'error' && state.reason === 'off') actions?.openSettings('labs');
      else actions?.openSettings('general', { reveal: { section: DICTATION.copy.settings.name } });
      ctl.dismiss();
      return;
    }
    ctl.toggle();
  };

  // Ticket 1680: until dictation is set up (no speech key, or switched off) the box is text only: no mic, no error. It appears once it is ready.
  if (status && !status.ready && (status.reason === 'noEngine' || status.reason === 'off') && phase === 'idle') return null;
  return (
    <div data-dictation data-phase={phase} className={cn('ml-auto flex min-w-0 shrink items-center justify-end gap-1', className)}>
      {recording ? (
        <div data-dictation-pill role="group" aria-label={C.recording} className="flex h-control min-w-0 items-center gap-2 rounded-full bg-overlay-hover pr-0.5 pl-3 text-foreground">
          <span aria-hidden data-rec-dot className="size-2 shrink-0 rounded-full bg-foreground" />
          <span data-rec-clock className="type-meta shrink-0 tabular-nums">
            {state.elapsedMs >= DICTATION.warnAtMs ? C.left(voiceClock(VOICE_NOTES.maxDurationMs - state.elapsedMs)) : voiceClock(state.elapsedMs)}
          </span>
          <LevelMeter levels={state.levels} />
          <Tooltip label={C.cancelHint}>
            <IconButton label={C.cancel} size="sm" shape="round" variant="quiet" data-dictation-cancel onClick={() => { ctl.cancel(); box.current?.focus(); }}><X /></IconButton>
          </Tooltip>
        </div>
      ) : phase === 'working' ? (
        <div data-dictation-pill className="flex h-control min-w-0 items-center gap-2 rounded-full pr-0.5 pl-3 text-muted-foreground">
          <span className="type-meta min-w-0 truncate">{C.working}</span>
          <Tooltip label={C.cancelWorking}>
            <IconButton label={C.cancelWorking} size="sm" shape="round" variant="quiet" data-dictation-cancel onClick={() => { ctl.cancel(); box.current?.focus(); }}><X /></IconButton>
          </Tooltip>
        </div>
      ) : phase === 'done' ? (
        <div data-dictation-pill className="flex h-control min-w-0 items-center gap-1.5 pr-1 text-muted-foreground">
          <Check aria-hidden className="size-icon-sm shrink-0" />
          <span className="type-meta min-w-0 truncate">{state.atLimit ? C.stoppedAtLimit : C.added}</span>
        </div>
      ) : phase === 'error' ? (
        <div data-dictation-pill data-dictation-error className="flex h-control min-w-0 items-center gap-1.5 text-danger-text">
          <CircleAlert aria-hidden className="size-icon-sm shrink-0" />
          <Tooltip label={state.text} className="min-w-0">
            <span data-dictation-brief tabIndex={0} className="type-meta min-w-0 truncate rounded-sm focus-ring">{state.reason === 'micDenied' ? C.brief.micDenied(PRODUCT_NAME) : C.brief[state.reason]}</span>
          </Tooltip>
          {fix ? (
            <Button size="sm" variant="quiet" data-dictation-fix className="shrink-0 text-foreground" onClick={runFix}>
              {fix === 'privacy' ? C.openPrivacy : fix === 'settings' ? C.openSettings : C.tryAgain}
            </Button>
          ) : null}
          <IconButton label={C.dismiss} size="sm" shape="round" variant="quiet" tooltip data-dictation-dismiss onClick={() => ctl.dismiss()}><X /></IconButton>
        </div>
      ) : null}
      <Tooltip label={tip}>
        <IconButton label={label} shape="round" size="md" variant={recording ? 'subtle' : 'quiet'} data-dictate aria-pressed={recording}
          aria-busy={working || undefined} disabled={disabled || working} onPointerEnter={() => setWanted(true)} onFocus={() => setWanted(true)} onClick={() => { if (!preview) ctl.toggle(); }}>
          {working ? <Loader className="text-current!" /> : recording ? <Check /> : <Mic />}
        </IconButton>
      </Tooltip>
      <span aria-live="polite" className="sr-only">{live}</span>
    </div>
  );
});

/** The quick fix offered beside an error, if any. */
function fixFor(reason: string): 'privacy' | 'settings' | 'retry' | null {
  if (reason === 'micDenied') return 'privacy';
  if (reason === 'off' || reason === 'noEngine' || reason === 'keyRefused' || reason === 'noCredit') return 'settings';
  if (reason === 'noSpeech' || reason === 'failed' || reason === 'unreachable' || reason === 'micBusy') return 'retry';
  return null;
}

/** Five bars of the last few level readings (newest on the right). Height is a transform, so nothing around it moves. */
function LevelMeter({ levels }: { levels: readonly number[] }) {
  return (
    <span aria-hidden data-rec-level className="flex h-4 shrink-0 items-center gap-0.5">
      {levels.map((v, i) => (
        <span key={i} className="h-4 w-0.5 origin-center rounded-full bg-foreground transition-quick"
          style={{ transform: `scaleY(${Math.max(DICTATION.meterFloor, v).toFixed(3)})` }} />
      ))}
    </span>
  );
}

export { IDLE };
