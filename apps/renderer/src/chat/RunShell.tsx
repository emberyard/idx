import { RUN_SHELL, keysFor } from '#config';
import { ChevronDown, Play } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { usePrefs } from '../theme/prefs';
import { Button, DropdownMenu, IconButton, Tooltip, toast } from '../ui';
import { linksFor } from './activeLinks';
import { type ChatLinks, useChatLinks } from './ChatLinks';
import { cleanShellText } from '../terminal/shell-payload';
import { assessRisk, blockKey, commandText, isShellBlock, lastShellBlock, needsConfirm, rememberConfirmed, type Risk, type RiskSettings } from './shellRun';

/*
 * ticket 541: Run and Paste on the shell code blocks of an answer. `useRunShell` is the one place that decides (is this a shell
 * block, does Run ask first, what happened); `RunButtons` (in the block's header) and `RunConfirm` (under it) draw it. The
 * wording is `RUN_SHELL.copy`; the rules are in `shellRun.ts`; the terminal side is `terminal/sendToTerminal.ts`.
 * Run never starts by itself: it needs the click, Return on the focused button, or ⌥⌘R (`runLastShell`).
 */

const C = RUN_SHELL.copy;

interface SentNote { name: string; terminalId: string; run: boolean; drawer: boolean }
interface RunState {
  /** What each block (by key) last sent, so the note survives the block being drawn again. */
  sent: Record<string, SentNote>;
  /** A block whose confirm ⌥⌘R wants open. */
  confirmFor: string | null;
  note(key: string, n: SentNote | null): void;
  askConfirm(key: string | null): void;
}
export const useRunState = create<RunState>((set) => ({
  sent: {},
  confirmFor: null,
  note: (key, n) => set((s) => {
    const { [key]: _old, ...rest } = s.sent;
    return { sent: n ? { ...rest, [key]: n } : rest };
  }),
  askConfirm: (key) => set({ confirmFor: key }),
}));

const settingsNow = (): RiskSettings => {
  const p = usePrefs.getState();
  return { off: p.runShellOff, custom: p.runShellCustom, confirmAll: p.runShellConfirmAll };
};

async function send(links: ChatLinks, key: string, text: string, run: boolean): Promise<boolean> {
  const r = await links.sendToTerminal?.(text, run);
  if (!r || !r.ok) { toast({ title: r?.message ?? C.failed, tone: 'warning' }); return false; }
  useRunState.getState().note(key, { name: r.name, terminalId: r.terminalId, run: r.run, drawer: r.drawer });
  window.setTimeout(() => { if (useRunState.getState().sent[key]?.terminalId === r.terminalId) useRunState.getState().note(key, null); }, RUN_SHELL.noteMs);
  return true;
}

export interface RunShell {
  key: string;
  text: string;
  risk: Risk;
  confirming: boolean;
  busy: boolean;
  note: SentNote | null;
  run(): void;
  paste(): void;
  confirm(): void;
  cancel(): void;
  show(): void;
}

/** null = this block gets no Run (not shell, Run switched off, or no terminals here). */
export function useRunShell(code: string, lang: string | undefined, wanted: boolean): RunShell | null {
  const links = useChatLinks();
  const enabled = usePrefs((p) => p.runShellEnabled);
  const off = usePrefs((p) => p.runShellOff);
  const custom = usePrefs((p) => p.runShellCustom);
  const confirmAll = usePrefs((p) => p.runShellConfirmAll);
  const settings = useMemo<RiskSettings>(() => ({ off, custom, confirmAll }), [off, custom, confirmAll]);
  const runnable = wanted && enabled && links?.sendToTerminal !== undefined && isShellBlock(lang, code);
  const key = blockKey(links?.projectId ?? '', code);
  const text = useMemo(() => (runnable ? cleanShellText(commandText(code)) : ''), [runnable, code]);
  const root = links?.root ?? '';
  const risk = useMemo(() => (runnable ? assessRisk(text, root, settings) : { ids: [], reasons: [] }), [runnable, text, root, settings]);
  const note = useRunState((s) => s.sent[key] ?? null);
  const asked = useRunState((s) => s.confirmFor === key);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  // ⌥⌘R asked this block to show its confirm.
  useEffect(() => {
    if (!asked || !runnable) return;
    setConfirming(true);
    useRunState.getState().askConfirm(null);
  }, [asked, runnable]);
  if (!runnable || !links) return null;
  const go = (run: boolean): void => {
    setBusy(true);
    void send(links, key, text, run).finally(() => setBusy(false));
  };
  return {
    key, text, risk, confirming, busy, note,
    run: () => { if (needsConfirm(risk, settings)) setConfirming(true); else go(true); },
    paste: () => { setConfirming(false); go(false); },
    confirm: () => { rememberConfirmed(risk.ids); setConfirming(false); go(true); },
    cancel: () => setConfirming(false),
    show: () => { if (note) links.showTerminal?.(note.terminalId); },
  };
}

const HEADER_BTN = 'inline-flex h-control-xs shrink-0 items-center gap-1 rounded-md px-1.5 text-well-muted transition-quick hover:bg-well-border hover:text-well-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-(--idx-effect-disabled-opacity)';

/** In the block's header: the note, Run, and the menu with Paste without running. */
export function RunButtons({ run }: { run: RunShell }) {
  return (
    <>
      {run.note ? (
        <span data-run-note className="mr-1 flex min-w-0 items-center gap-1.5 truncate text-well-muted" role="status">
          <span className="truncate">{run.note.run ? C.sentRun(run.note.name) : C.sentPaste(run.note.name)}</span>
          <button type="button" data-run-show aria-label={C.showAria(run.note.name)} onClick={run.show}
            className="rounded-sm px-1 text-well-foreground underline decoration-well-muted underline-offset-2 hover:decoration-well-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{C.show}</button>
        </span>
      ) : null}
      <Tooltip label={C.runHint} keys={keysFor('shell.runLast')}>
        <button type="button" data-run-shell aria-label={C.runAria} disabled={run.busy} onClick={run.run} className={HEADER_BTN}>
          <Play className="size-icon-sm" aria-hidden />{C.run}
        </button>
      </Tooltip>
      <DropdownMenu label={C.more} align="end"
        entries={[{ kind: 'item', id: 'paste-only', label: C.pasteOnly, description: C.pasteHint, onSelect: run.paste }]}
        trigger={(p) => <IconButton {...p} label={C.more} size="xs" variant="ghost-muted" data-run-more className="text-well-muted hover:bg-well-border hover:text-well-foreground"><ChevronDown /></IconButton>} />
    </>
  );
}

/** Under the header while Run asks first: the exact text, why, and a calm choice. Cancel has the focus. */
export function RunConfirm({ run }: { run: RunShell }) {
  const cancel = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { cancel.current?.focus({ preventScroll: true }); box.current?.scrollIntoView({ block: 'nearest' }); }, []);
  const why = run.risk.reasons.length > 0 ? C.confirmWhy(run.risk.reasons) : C.confirmAll;
  return (
    <div ref={box} data-run-confirm role="group" aria-label={C.confirmTitle}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); run.cancel(); } }}
      className="border-b border-well-border bg-well px-3 py-2 font-sans text-xs text-well-foreground">
      <p className="font-medium">{C.confirmTitle}</p>
      <p className="text-well-muted">{why}</p>
      <pre data-run-confirm-text className="code-scroll mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md border border-well-border bg-well-raised p-2 font-mono text-code">{run.text}</pre>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button size="xs" variant="primary" data-run-confirm-run onClick={run.confirm}>{C.confirmRun}</Button>
        <Button ref={cancel} size="xs" variant="outline" data-run-confirm-cancel onClick={run.cancel}>{C.confirmCancel}</Button>
        <span className="text-well-muted">{run.risk.reasons.length > 0 ? C.confirmRemember : ''}</span>
      </div>
    </div>
  );
}

/**
 * ⌥⌘R: Run the last shell block of the last answer. Same rules as the click: a risky text (or "Ask before every Run") opens
 * that block's confirm instead and sends nothing; otherwise it is sent at once. The note appears on the block.
 */
export function runLastShell(projectId: string | null, answerMarkdown: string | null): void {
  const links = linksFor(projectId);
  const prefs = usePrefs.getState();
  if (!prefs.runShellEnabled) { toast({ title: C.disabled, tone: 'neutral' }); return; }
  const block = answerMarkdown ? lastShellBlock(answerMarkdown) : null;
  if (!block) { toast({ title: C.nothingToRun, tone: 'neutral' }); return; }
  if (!links?.sendToTerminal) return;
  const text = cleanShellText(commandText(block.code));
  const key = blockKey(links.projectId ?? '', block.code);
  const settings = settingsNow();
  const risk = assessRisk(text, links.root, settings);
  if (needsConfirm(risk, settings)) {
    useRunState.getState().askConfirm(key);
    // No block took it (it is not drawn): say so rather than doing nothing.
    window.setTimeout(() => { if (useRunState.getState().confirmFor === key) { useRunState.getState().askConfirm(null); toast({ title: C.reviewFirst, tone: 'neutral' }); } }, RUN_SHELL.confirmPickupMs);
    return;
  }
  void send(links, key, text, true);
}
