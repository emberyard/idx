import { EDIT_PROMPT } from '#config';
import { Pencil } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useActions } from '../store/context';
import { Button, IconButton, Kbd, Textarea, Tooltip } from '../ui';
import { DictationButton } from '../composer/dictation/DictationButton';

/**
 * ticket 1183 (UX-31): edit a sent prompt inside its own bubble and resend it. The pencil sits beside the bubble like Restore (hover or focus).
 * Enter resends, Shift+Enter is a new line, Esc cancels. The words next to the field say what happens to the turns after it: a new chat starts
 * from this message (the host's conversation rewind) and the edited text is sent there; this chat is kept as it is.
 */
export function EditPromptButton({ onEdit }: { onEdit: () => void }) {
  return (
    <Tooltip label={EDIT_PROMPT.edit} className="absolute right-full top-1/2 mr-9 -translate-y-1/2">
      <IconButton label={EDIT_PROMPT.edit} size="sm" variant="quiet" data-testid="edit-prompt"
        className="opacity-0 transition-quick group-hover/user:opacity-100 focus-visible:opacity-100" onClick={onEdit}>
        <Pencil aria-hidden className="size-icon-sm" />
      </IconButton>
    </Tooltip>
  );
}

export function EditPrompt({ sessionId, promptId, text, onDone }: { sessionId: string; promptId: string; text: string; onDone: () => void }) {
  const actions = useActions();
  const [value, setValue] = useState(text);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = box.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, []);
  const resend = async () => {
    const next = value.trim();
    if (busy || next === '') return;
    setBusy(true);
    const r = await actions.rewindTo(sessionId, promptId, 'conversation', { resend: next });
    if (r === null) { setBusy(false); return; }
    onDone();
  };
  return (
    <div data-edit-prompt className="flex w-full min-w-0 flex-col gap-2">
      <Textarea ref={box} aria-label={EDIT_PROMPT.label} value={value} disabled={busy} onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onDone(); }
          else if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); void resend(); }
        }} />
      <p className="text-xs text-muted-foreground">{EDIT_PROMPT.note}</p>
      <div className="flex justify-end gap-2">
        <DictationButton box={box} disabled={busy} onText={(t, caret) => { setValue(t); requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(caret, caret); }); }} />
        <Button size="sm" variant="secondary" disabled={busy} onClick={onDone}>{EDIT_PROMPT.cancel}<Kbd keys="esc" /></Button>
        <Button size="sm" variant="primary" disabled={busy || value.trim() === ''} onClick={() => void resend()}>{EDIT_PROMPT.resend}<Kbd keys="enter" tone="on-primary" /></Button>
      </div>
    </div>
  );
}
