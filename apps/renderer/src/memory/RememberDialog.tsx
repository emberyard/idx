import { CircleAlert } from 'lucide-react';
import { APP_MEMORY } from '#config';
import { maskMemoryText } from '@idx/protocol/app-memory';
import { useEffect, useState } from 'react';
import { errorMessage } from '../lib/useAsync';
import { useActions, useClient, useIdx } from '../store/context';
import { projectLabel } from '../store/selectors';
import { Button, Dialog, DialogFooter, Segmented } from '../ui';
import { Textarea } from '../ui/Textarea';

/** Save one note. A key is masked before it is stored. A note that is only a key is refused. */
export function RememberDialog() {
  const draft = useIdx((s) => s.remember);
  const actions = useActions();
  const client = useClient();
  const projectName = useIdx((s) => projectLabel(draft?.projectId ? s.projects[draft.projectId] : undefined)) || APP_MEMORY.scope.project;
  const [text, setText] = useState('');
  const [scope, setScope] = useState<'you' | 'project'>('you');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!draft) return;
    setText(draft.text.slice(0, APP_MEMORY.textMax));
    setScope(draft.scope ?? (draft.projectId ? 'project' : 'you'));
    setError(null);
    setBusy(false);
  }, [draft]);

  const masked = maskMemoryText(text);
  const open = draft !== null;
  const save = async () => {
    if (!draft || masked.refused || text.trim() === '' || busy) return;
    setBusy(true);
    setError(null);
    try {
      await client.call('memory.save', {
        text,
        scope,
        origin: 'remember',
        ...(scope === 'project' && draft.projectId ? { projectId: draft.projectId } : {}),
        ...(draft.sessionId ? { sessionId: draft.sessionId } : {}),
        ...(draft.messageId ? { messageId: draft.messageId } : {}),
        ...(draft.title ? { title: draft.title } : {}),
        ...(draft.agent ? { agent: draft.agent } : {}),
      });
      actions.touchMemory();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) actions.closeRemember(); }} title={APP_MEMORY.copy.rememberTitle} description={APP_MEMORY.copy.rememberHelp} size="md" variant="form">
      {draft ? (
        <form className="flex flex-col gap-3 p-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <Segmented label={APP_MEMORY.copy.pageTitle} size="sm" value={scope} onValueChange={setScope} options={[
            { value: 'you', label: APP_MEMORY.scope.you, hint: APP_MEMORY.copy.youHelp },
            { value: 'project', label: projectName, disabled: !draft.projectId, hint: draft.projectId ? APP_MEMORY.copy.projectHelp : APP_MEMORY.copy.noProject },
          ]} />
          <Textarea aria-label={APP_MEMORY.copy.rememberTitle} data-testid="remember-text" rows={4} maxLength={APP_MEMORY.textMax} value={text} onChange={(e) => setText(e.target.value)} />
          {masked.refused ? <p className="flex items-center gap-1 type-meta text-danger-text" role="alert"><CircleAlert aria-hidden className="size-icon-sm shrink-0" />{APP_MEMORY.copy.secretRefused}</p> : null}
          {!masked.refused && masked.text !== text ? (
            <p className="type-meta text-muted-foreground" data-testid="remember-masked">{APP_MEMORY.copy.maskedPreview}: {masked.text}</p>
          ) : null}
          {error ? <p className="flex items-center gap-1 type-meta text-danger-text" role="alert"><CircleAlert aria-hidden className="size-icon-sm shrink-0" />{error}</p> : null}
          <DialogFooter className="p-0">
            <Button variant="ghost" type="button" onClick={() => actions.closeRemember()}>{APP_MEMORY.copy.cancel}</Button>
            <Button type="submit" data-testid="remember-save" disabled={busy || masked.refused || text.trim() === ''}>{APP_MEMORY.copy.save}</Button>
          </DialogFooter>
        </form>
      ) : null}
    </Dialog>
  );
}
