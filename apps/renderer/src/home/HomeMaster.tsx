import { MASTER_CHAT } from '@idx/protocol/config-master';
import { Folder, MessageSquare } from 'lucide-react';
import { Composer } from '../composer/Composer';
import { useMasterOn, useWorkCountsByProject } from '../master/useMaster';
import type { WorkCountsRow } from '../host/rpc';
import { type ChatScope, ChatScopeProvider } from '../store/chatScope';
import { useActions, useIdx } from '../store/context';
import { projectLabel } from '../store/selectors';
import { BetaMark, Card, isBeta, Row } from '../ui';

const C = MASTER_CHAT.home.copy;
/** The pickers of this box are the draft's (no chat is in front of them), whatever chat the window last showed. */
const HOME_SCOPE: ChatScope = { sessionId: null, focused: true, column: 0, columns: 1, rail: false, coordinator: true };

/**
 * ticket 1587 slice 4: the app-level master on Home. A box that asks the one master above all projects (or hands it work), and one row of per-project
 * cards. The figures are the host's `work.countsByProject` (the one function; this file never counts). Rendered only while Labs `master.chat` is On.
 */
export function HomeMaster({ rows: given }: { rows?: WorkCountsRow[] | null } = {}) {
  const on = useMasterOn();
  const actions = useActions();
  // ticket 1620: the Home page reads the host's counts once and hands them down (the Working group reads the same rows); alone, the box reads them itself.
  const own = useWorkCountsByProject(on && given === undefined);
  const rows = given !== undefined ? given : own;
  const projects = useIdx((s) => s.projects);
  if (!on) return null;
  // Cards: projects that have work (the host sends one row each) and the "no project" row, which is always there. Names come from the store; a project the window has not loaded yet is left out.
  const cards = (rows ?? []).flatMap((r) => {
    if (r.projectId === null) return [{ key: 'none', id: null as string | null, name: C.noProject, hover: C.noProjectHover, r }];
    const p = projects[r.projectId];
    return p && !p.quick ? [{ key: r.projectId, id: r.projectId as string | null, name: projectLabel(p), hover: C.cardHover(projectLabel(p)), r }] : [];
  });
  return (
    <section data-home-master aria-label={C.boxLabel} className="flex min-w-0 flex-col gap-3">
      {isBeta(MASTER_CHAT.labId) ? <div data-home-master-beta className="flex min-w-0 items-center"><BetaMark labId={MASTER_CHAT.labId} /></div> : null}
      {/* ticket 1602: the SAME message box as New chat (the real Composer in draft mode); its target is the all-projects coordinator. */}
      <ChatScopeProvider value={HOME_SCOPE}>
        <div data-home-master-box className="min-w-0"><Composer /></div>
      </ChatScopeProvider>
      {cards.length > 0 ? <h2 className="group-label">{C.cardsLabel}</h2> : null}
      {cards.length > 0 ? (
        <ul aria-label={C.cardsLabel} data-home-master-cards className="flex min-w-0 flex-wrap gap-2">
          {cards.map((c) => (
            <li key={c.key} className="min-w-48 flex-1 basis-48">
              <Card size="sm" padded={false}>
                <Row variant="list" size="lg" aria-description={c.hover} title={c.name}
                  leading={c.id === null ? <MessageSquare aria-hidden /> : <Folder aria-hidden />}
                  description={C.cardLine(c.r.working, c.r.needsYou, c.r.done, c.r.open + c.r.done)}
                  onClick={() => void (c.id === null ? actions.openBrowser({ kind: 'chats', projectId: null }) : actions.openMaster(c.id))}
                  controlProps={{ 'data-home-master-card': c.key }} />
              </Card>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
