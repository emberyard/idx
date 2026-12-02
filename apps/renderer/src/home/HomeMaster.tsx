import { MASTER_CHAT } from '@idx/protocol/config-master';
import { ArrowUp, Folder, MessageSquare, Network } from 'lucide-react';
import { type KeyboardEvent, useState } from 'react';
import { AccountChip } from '../composer/switcher/AccountChip';
import { SwitchChip, switcherScope } from '../composer/switcher/ModelSwitcher';
import { useMasterOn, useWorkCountsByProject } from '../master/useMaster';
import { type ChatScope, ChatScopeProvider } from '../store/chatScope';
import { useActions, useIdx } from '../store/context';
import { projectLabel } from '../store/selectors';
import { Button, Card, Textarea } from '../ui';

const C = MASTER_CHAT.home.copy;
/** The pickers of this box are the draft's (no chat is in front of them), whatever chat the window last showed. */
const DRAFT_SCOPE: ChatScope = { sessionId: null, focused: false, column: 0, columns: 1, rail: false };

/**
 * ticket 1587 slice 4: the app-level master on Home. A box that asks the one master above all projects (or hands it work), and one row of per-project
 * cards. The figures are the host's `work.countsByProject` (the one function; this file never counts). Rendered only while Labs `master.chat` is On.
 */
export function HomeMaster() {
  const on = useMasterOn();
  const actions = useActions();
  const rows = useWorkCountsByProject(on);
  const projects = useIdx((s) => s.projects);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!on) return null;
  const send = async (): Promise<void> => {
    const t = text.trim();
    if (t === '' || busy) return;
    setBusy(true); setFailed(false);
    try {
      const r = await actions.askAppMaster(t);
      if (r.sent) setText(''); else setFailed(true);
    } finally { setBusy(false); }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
  };
  // Cards: projects that have work (the host sends one row each) and the "no project" row, which is always there. Names come from the store; a project the window has not loaded yet is left out.
  const cards = (rows ?? []).flatMap((r) => {
    if (r.projectId === null) return [{ key: 'none', id: null as string | null, name: C.noProject, hover: C.noProjectHover, r }];
    const p = projects[r.projectId];
    return p && !p.quick ? [{ key: r.projectId, id: r.projectId as string | null, name: projectLabel(p), hover: C.cardHover(projectLabel(p)), r }] : [];
  });
  return (
    <section data-home-master aria-label={C.boxLabel} className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-3">
        <Textarea data-home-master-box aria-label={C.boxLabel} placeholder={C.boxPlaceholder} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} disabled={busy} className="border-transparent" />
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span data-home-master-name className="inline-flex items-center gap-1.5 type-meta text-muted-foreground"><Network aria-hidden className="size-icon-sm" />{MASTER_CHAT.appMaster.title}</span>
          <ChatScopeProvider value={DRAFT_SCOPE}>
            <div data-home-master-pickers className="ms-auto flex min-w-0 flex-wrap items-center gap-1">
              <AccountChip scope={switcherScope(null, null)} />
              <SwitchChip scope={switcherScope(null, null)} />
            </div>
          </ChatScopeProvider>
          {failed ? <span role="status" data-home-master-failed className="type-meta text-muted-foreground">{C.sendFailed}</span> : null}
          <Button size="sm" variant="primary" data-home-master-send aria-label={C.send} disabled={busy || text.trim() === ''} onClick={() => void send()} ><ArrowUp aria-hidden /></Button>
        </div>
      </div>
      {cards.length > 0 ? <h2 className="group-label">{C.cardsLabel}</h2> : null}
      {cards.length > 0 ? (
        <ul aria-label={C.cardsLabel} data-home-master-cards className="flex min-w-0 flex-wrap gap-2">
          {cards.map((c) => (
            <li key={c.key} className="min-w-48 flex-1 basis-48">
              <Card size="sm" padded={false}>
                <button type="button" data-home-master-card={c.key} title={c.hover} onClick={() => void (c.id === null ? actions.openBrowser({ kind: 'chats', projectId: null }) : actions.openMaster(c.id))}
                  className="flex w-full min-w-0 flex-col items-start gap-1 rounded-lg p-3 text-left hover:bg-muted focus-ring">
                  <span className="flex w-full min-w-0 items-center gap-2 text-sm font-medium text-foreground">
                    {c.id === null ? <MessageSquare aria-hidden className="size-icon-sm shrink-0" /> : <Folder aria-hidden className="size-icon-sm shrink-0" />}
                    <span className="min-w-0 truncate">{c.name}</span>
                  </span>
                  <span data-home-master-line className="type-meta text-muted-foreground">{C.cardLine(c.r.working, c.r.needsYou, c.r.done, c.r.open + c.r.done)}</span>
                </button>
              </Card>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
