import { CLAUDE_CLI, GEMINI_CLI, LAYOUT, RENDERER, shortcutInfo } from '#config';
import { formatShortcut } from '../lib/format';
import { ArrowUp, Paperclip, Square } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { useNarrowerThan } from '../lib/useElementWidth';
import { useReadingWidth } from '../lib/readingWidth';
import type { SendMode } from '../store/actions';
import { ClaudeSetupNotice } from '../claude/ClaudeSetupNotice';
import { GeminiSetupNotice } from '../gemini/GeminiSetupNotice';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { EMPTY_MESSAGES, EMPTY_QUEUE } from '../store/store';
import { IconButton, type ListboxOption, moveActive, optionDomId, Tooltip } from '../ui';
import { preload } from '../host/preload';
import { useShortcuts } from '../keys/shortcuts';
import { toast } from '../ui';
import { useAttachments } from './attachments';
import { classifyPaste, spliceText } from './paste';
import { AttachmentStrip } from './AttachmentStrip';
import { useComposerResize } from './ComposerResize';
import { COMPOSER_MENU_ID, ComposerMenu } from './ComposerMenu';
import { ModelPicker, ModePicker, ProfilePicker } from './Pickers';
import { useHintFits } from './toolbarFit';
import { applyCompletion, detectTrigger, isTerminalOnly, terminalCommand, type Trigger } from './trigger';
import type { SlashCommand } from '../host/rpc';
import { HISTORY_IDLE, type HistoryState, historyStep, keyIntent, promptHistory } from './logic';

const QUEUE_HINT = '↵ to queue · ⌘↵ to redirect';
const STOP_TOOLTIP = `Stop (${shortcutInfo('turn.stop').keys.map(formatShortcut).join(' or ')})`;

/** Home and an empty sandbox are a fresh chat; in a project the composer asks for a change. */
const composerPlaceholder = (emptySandbox: boolean): string =>
  emptySandbox ? 'Start a chat · @ for files · / for commands' : 'Describe the change · @ for files · / for commands';

/**
 * `onLeave` (Home): ↓ with the caret at the end, or ↑ at the start, hands the keyboard to the list below;
 * it returns false when there is nothing to move to, and the key does what it normally does.
 */
export function Composer({ onLeave }: { onLeave?: (dir: 'first' | 'last') => boolean } = {}) {
  const actions = useActions();
  const projectId = useIdx((s) => s.activeProjectId);
  const sessionId = useIdx((s) => (s.activeProjectId ? s.activeSessionByProject[s.activeProjectId] ?? null : null));
  const status = useIdx((s) => (sessionId ? s.sessions[sessionId]?.status : undefined));
  const pending = useIdx((s) => (sessionId ? (s.permissions[sessionId]?.length ?? 0) > 0 : false));
  const queued = useIdx((s) => (sessionId ? s.queued[sessionId] ?? EMPTY_QUEUE : EMPTY_QUEUE));
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const prompts = useMemo(() => promptHistory(messages, RENDERER.historyLimit), [messages]);
  const emptySandbox = useIdx((s) => (s.activeProjectId ? s.projects[s.activeProjectId]?.kind === 'sandbox' : true)) && messages.length === 0;
  const focusNonce = useIdx((s) => s.composerFocus);
  const startingChat = useIdx((s) => s.startingChat);
  const idxStoreForDraft = useIdxStore();
  const draftKey = useRef(projectId ?? '');
  draftKey.current = projectId ?? '';
  const [text, setText] = useState(() => idxStoreForDraft.getState().composerDrafts[projectId ?? ''] ?? '');
  const textRef = useRef(text);
  textRef.current = text;
  // Unsent text survives the composer going away (e.g. Settings and back): saved on unmount, taken on the next mount.
  useEffect(() => {
    const take = (d: Record<string, string>, key: string) => { const { [key]: _taken, ...rest } = d; return rest; };
    idxStoreForDraft.setState((s) => ({ composerDrafts: take(s.composerDrafts, draftKey.current) }));
    return () => {
      const key = draftKey.current;
      const value = textRef.current;
      idxStoreForDraft.setState((s) => ({ composerDrafts: value.trim() ? { ...take(s.composerDrafts, key), [key]: value } : take(s.composerDrafts, key) }));
    };
  }, [idxStoreForDraft]);
  /** ticket 46: Claude Code was not found for this place's last send (kept in the store: it outlives an unmount). */
  const claudeNotice = useIdx((s) => (s.claudeNotice && s.claudeNotice.key === (projectId ?? '') ? s.claudeNotice : null));
  /** The session stopped (status error): its reason, which used to exist only in the database. */
  const stoppedReason = useIdx((s) => (sessionId && s.sessions[sessionId]?.status === 'error' ? s.sessions[sessionId]?.lastError ?? null : null));
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [hist, setHist] = useState<HistoryState>(HISTORY_IDLE);
  const box = useRef<HTMLTextAreaElement>(null);
  const working = status === 'working';
  const toolbar = useRef<HTMLDivElement>(null);
  const hintFits = useHintFits(toolbar);
  const compact = useNarrowerThan(toolbar, LAYOUT.composerCompactMaxWidth);
  const readingWidth = useReadingWidth();
  useEffect(() => { if (focusNonce > 0) box.current?.focus(); }, [focusNonce]);
  // Files ▸ Mention in chat: append once, then clear so a remounted composer never re-applies it.
  const insert = useIdx((s) => s.composerInsert);
  const idxStore = useIdxStore();
  useEffect(() => {
    if (!insert) return;
    setText((t) => `${t}${t && !/\s$/.test(t) ? ' ' : ''}${insert.text} `);
    idxStore.setState({ composerInsert: null });
  }, [insert, idxStore]);

  const att = useAttachments();
  const attachmentRefs = att.refs;
  // Browser ▸ Attach page screenshot: add once, then clear (same contract as composerInsert).
  const attach = useIdx((s) => s.composerAttach);
  const addPaths = att.addPaths;
  useEffect(() => {
    if (!attach) return;
    idxStore.setState({ composerAttach: null });
    if (attach.paths.length > 0 || attach.skipped) void addPaths(attach.paths, attach.skipped ?? 0);
  }, [attach, addPaths, idxStore]);
  const clearAttachments = att.clear;
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const sizing = useComposerResize();
  useShortcuts({
    'composer.pasteScreenshot': () => {
      void preload().pasteLastScreenshot().then((path) => {
        if (path) void att.addPaths([path]);
        else toast({ title: 'No recent screenshot found', tone: 'warning' });
      });
    },
  });
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [menuOptions, setMenuOptions] = useState<ListboxOption[]>([]);
  const [activeOpt, setActiveOpt] = useState<string | null>(null);
  const menuOpen = trigger !== null && (trigger.kind === '/' || projectId !== null);
  // Terminal-only names the host flagged for this session (sending one alone opens a terminal).
  const terminalNames = useRef<ReadonlySet<string>>(new Set());
  const onCommands = useCallback((list: readonly SlashCommand[]) => {
    terminalNames.current = new Set(list.filter(isTerminalOnly).map((c) => c.name));
  }, []);
  const onOptions = useCallback((opts: ListboxOption[]) => {
    setMenuOptions(opts);
    setActiveOpt((cur) => (opts.some((o) => o.id === cur) ? cur : opts[0]?.id ?? null));
  }, []);
  const complete = (insert: string) => {
    if (!trigger) return;
    const r = applyCompletion(text, trigger, insert);
    setText(r.text);
    setTrigger(insert.endsWith('/') ? detectTrigger(r.text, r.caret) : null);
    requestAnimationFrame(() => box.current?.setSelectionRange(r.caret, r.caret));
  };

  const submit = async (mode: SendMode) => {
    if (startingChat) return; // keep the text; Send comes back once the new chat is in front
    const body = text.trim();
    if (!body && att.items.length === 0) return;
    const termCmd = att.texts.length === 0 ? terminalCommand(body, terminalNames.current) : null;
    if (termCmd) {
      setText('');
      await actions.openTerminal(sessionId ?? undefined);
      toast({ title: `/${termCmd} opened in a terminal` });
      return;
    }
    setText('');
    setHist(HISTORY_IDLE);
    const attachments = attachmentRefs;
    const message = att.compose(body);
    const snapshot = att.items;
    clearAttachments();
    const key = draftKey.current;
    const result = await actions.send({ text: message, attachments, mode });
    if (result.sent) return;
    // ticket 46: a prompt that did not leave is never lost: text and attachments go back (anything typed since stays after it).
    if (!mounted.current) {
      // The composer went away while the send was in flight (e.g. Settings): park the text for its next mount.
      idxStore.setState((s) => {
        const now = s.composerDrafts[key] ?? '';
        return { composerDrafts: { ...s.composerDrafts, [key]: now.trim() ? `${body}\n${now}` : body } };
      });
      return;
    }
    setText((now) => (now.trim() ? `${body}\n${now}` : body));
    att.add(snapshot);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (menuOpen && trigger) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActiveOpt(moveActive(menuOptions, activeOpt, e.key === 'ArrowDown' ? 1 : -1)); return; }
      if ((e.key === 'Enter' || e.key === 'Tab') && activeOpt) { e.preventDefault(); const opt = menuOptions.find((o) => o.id === activeOpt); if (opt) complete(trigger.kind === '@' ? `@${opt.id}` : `/${opt.id}`); return; }
      // Nothing to pick ("No matching …"): the menu closes and Enter does what it does without one (send).
      if (e.key === 'Enter' && !activeOpt) setTrigger(null);
      if (e.key === 'Escape') { e.preventDefault(); setTrigger(null); return; }
    }
    if (e.key === 'Escape' && working && !e.nativeEvent.isComposing) { e.preventDefault(); void actions.interrupt(); return; }
    const el = e.currentTarget;
    if (onLeave && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.shiftKey && !e.metaKey && !e.altKey && !e.nativeEvent.isComposing) {
      const edge = e.key === 'ArrowDown' ? el.selectionStart === el.value.length : el.selectionEnd === 0;
      if (edge && onLeave(e.key === 'ArrowDown' ? 'first' : 'last')) { e.preventDefault(); return; }
    }
    const intent = keyIntent(
      { key: e.key, shiftKey: e.shiftKey, metaKey: e.metaKey, isComposing: e.nativeEvent.isComposing },
      { working, menuOpen: menuOpen && !(e.key === 'Enter' && !activeOpt), caretAtStart: el.selectionStart === 0 && el.selectionEnd === 0, caretAtEnd: el.selectionStart === el.value.length, empty: text.length === 0, browsingHistory: hist.index !== null },
    );
    if (intent === 'none') return;
    e.preventDefault();
    if (intent === 'history-prev' || intent === 'history-next') {
      const r = historyStep(hist, intent === 'history-prev' ? 'prev' : 'next', prompts, text);
      setHist(r.state);
      setText(r.text);
      return;
    }
    void submit(intent);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(working ? 'queue' : 'send');
  };

  return (
    <div className={cn('mx-auto w-full px-gutter pb-4', readingWidth)}>
      {/* On Home the pre-flight above shows the same notice (re-checked), so it is not repeated here. */}
      {claudeNotice && projectId ? (
        claudeNotice.cli === 'gemini'
          ? <GeminiSetupNotice kind="missing" className="mb-2" detail={claudeNotice.detail}
              onRetry={() => { idxStore.setState({ claudeNotice: null }); if (text.trim() || att.items.length > 0) void submit('send'); else void actions.retrySession(); }} />
          : <ClaudeSetupNotice kind="missing" className="mb-2" detail={claudeNotice.detail}
              onRetry={() => { idxStore.setState({ claudeNotice: null }); if (text.trim() || att.items.length > 0) void submit('send'); else void actions.retrySession(); }} />
      ) : stoppedReason && !working ? (
        stoppedReason === CLAUDE_CLI.notFoundMessage
          ? <ClaudeSetupNotice kind="missing" className="mb-2" onRetry={() => { if (text.trim() || att.items.length > 0) void submit('send'); else void actions.retrySession(); }} />
          : stoppedReason === GEMINI_CLI.notFoundMessage
          ? <GeminiSetupNotice kind="missing" className="mb-2" onRetry={() => { if (text.trim() || att.items.length > 0) void submit('send'); else void actions.retrySession(); }} />
          : <p role="status" data-testid="session-stopped" className="mb-2 rounded-xl border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">This session stopped: {stoppedReason}. Send a message to start it again.</p>
      ) : null}
      <form
        aria-label="Composer"
        onSubmit={onSubmit}
        // Enter/leave stop here so the chat column's zone steps aside while the pointer is over the slab.
        onDragEnter={(e) => { if (e.dataTransfer.types.includes('Files')) e.stopPropagation(); }}
        onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; setDragging(true); } }}
        onDragLeave={(e) => { if (e.dataTransfer.types.includes('Files')) e.stopPropagation(); if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault(); e.stopPropagation(); setDragging(false);
          void att.addFiles(Array.from(e.dataTransfer.files), 'drop');
        }}
        className={cn(
          'composer-surface relative flex flex-col rounded-3xl transition-quick',
          dragging && 'ring-2 ring-ring/40',
        )}
      >
        {dragging ? (
          <div aria-hidden className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-3xl bg-background/80 text-sm font-medium text-foreground">
            Drop to attach
          </div>
        ) : null}
        {sizing.edge}
        {menuOpen && trigger ? (
          <ComposerMenu trigger={trigger} projectId={projectId} sessionId={sessionId} activeId={activeOpt}
            onActiveChange={setActiveOpt} onOptions={onOptions} onSelect={complete} onCommands={onCommands} />
        ) : null}
        {queued.length > 0 ? (
          <ul aria-label="Queued messages" className="flex flex-wrap gap-1 px-3 pt-3">
            {queued.map((q) => (
              <li key={q.id} className="max-w-full truncate rounded-md bg-hover px-2 py-0.5 text-xs text-muted-foreground">
                <span className="sr-only">Queued: </span>{q.text}
              </li>
            ))}
          </ul>
        ) : null}
        <AttachmentStrip items={att.items} onRemove={att.remove} onInline={(a) => {
          att.remove(a.id);
          setText((t) => `${t}${t && !/\s$/.test(t) ? '\n' : ''}${a.text}`);
          box.current?.focus();
        }} />
        <textarea
          ref={box}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData?.files ?? []);
            const pasted = e.clipboardData?.getData?.('text/plain') ?? '';
            // Spreadsheet / rich copies carry text plus a rendered image of it: the text is the content. Files
            // with a path (Finder) or a bare image (screenshot) attach.
            const onDisk = files.some((f) => preload().pathForFile(f) !== '');
            if (files.length > 0 && (onDisk || !pasted)) { e.preventDefault(); void att.addFiles(files, 'paste'); return; }
            if (!pasted) return;
            const kind = classifyPaste(pasted);
            if (kind.kind === 'inline') return; // the textarea keeps it as typed text, whitespace and all
            e.preventDefault();
            const el = e.currentTarget;
            const sel = { start: el.selectionStart, end: el.selectionEnd };
            const inline = () => {
              const r = spliceText(el.value, sel.start, sel.end, pasted);
              setText(r.text);
              setTrigger(detectTrigger(r.text, r.caret)); // a pasted `/rev` opens the menu like typing it
              requestAnimationFrame(() => box.current?.setSelectionRange(r.caret, r.caret));
            };
            if (kind.kind === 'text') { att.addText(pasted); return; }
            // Absolute paths / file URLs: attach the ones that exist; if none do, it was just text.
            void preload().prepareAttachments(kind.paths).then((results) => {
              if (results.some((r) => r.ok)) void att.addPaths(kind.paths);
              else inline();
            }, inline);
          }}
          aria-label="Message"
          rows={1}
          value={text}
          disabled={pending}
          onChange={(e) => { setText(e.target.value); setTrigger(detectTrigger(e.target.value, e.target.selectionStart)); if (hist.index !== null) setHist(HISTORY_IDLE); }}
          aria-controls={menuOpen ? COMPOSER_MENU_ID : undefined}
          aria-activedescendant={menuOpen && activeOpt ? optionDomId(COMPOSER_MENU_ID, activeOpt) : undefined}
          aria-autocomplete="list"
          onKeyDown={onKeyDown}
          placeholder={pending ? 'Answer the request above to continue' : startingChat ? 'Starting a new chat…' : composerPlaceholder(emptySandbox)}
          style={sizing.style}
          className="field-sizing-content min-h-composer-min w-full resize-none bg-transparent px-4 pt-3 text-prompt text-foreground outline-none placeholder:text-subtle-foreground disabled:opacity-(--idx-effect-disabled-opacity)"
        />
        {/* Room runs out in this order: profile label, model label, the queue hint, mode label (see toolbarFit.ts). */}
        <div ref={toolbar} role="group" aria-label="Message options" data-compact={compact || undefined} className="relative flex flex-wrap items-center gap-1 px-2.5 pb-2.5">
          <div role="group" aria-label="Session settings" data-pickers className="flex min-w-(--pickers-min) flex-1 items-center gap-1"><ModelPicker compact={compact} /><ModePicker /><ProfilePicker compact={compact} /></div>
          {working && hintFits ? <span className="shrink-0 whitespace-nowrap text-2xs text-muted-foreground">{QUEUE_HINT}</span> : null}
          {working ? <span data-hint-probe data-text={QUEUE_HINT} aria-hidden className="pointer-events-none invisible absolute whitespace-nowrap text-2xs before:content-[attr(data-text)]" /> : null}
          <div data-actions className="ml-auto flex shrink-0 items-center gap-1">
          <Tooltip label="Attach files">
            <IconButton label="Attach files" size="sm" variant="ghost-muted" disabled={pending} onClick={() => fileInput.current?.click()}><Paperclip /></IconButton>
          </Tooltip>
          <input ref={fileInput} type="file" multiple hidden onChange={(e) => { void att.addFiles(Array.from(e.target.files ?? []), 'drop'); e.target.value = ''; }} />
          {/* While a turn runs, Stop never hides: typing adds Queue beside it (↵ queues, ⌘↵ redirects). */}
          {working ? (
            <Tooltip label={STOP_TOOLTIP}>
              <IconButton label="Stop" shape="round" size="sm" variant="destructive" onClick={() => void actions.interrupt()}><Square /></IconButton>
            </Tooltip>
          ) : null}
          {!working || text.trim() || att.items.length > 0 ? (
            <IconButton type="submit" label={working ? 'Queue' : 'Send'} shape="round" size="sm" variant="primary" disabled={pending || startingChat || (!text.trim() && att.items.length === 0)}>
              <ArrowUp />
            </IconButton>
          ) : null}
          </div>
        </div>
      </form>
    </div>
  );
}
