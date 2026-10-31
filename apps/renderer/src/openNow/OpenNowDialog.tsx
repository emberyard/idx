import { ATTENTION_STATE, CLOSE_MANY, BROWSER_LOAD } from '#config';
import { Globe, MessageSquare, Server, SquareTerminal, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BrowserTab } from '../host/preload';
import { preload } from '../host/preload';
import { formatAge } from '../lib/format';
import { useDevServers, hostPort } from '../panel/devServer';
import { terminalLabels } from '../panel/TerminalPanel';
import { useChatAttention } from '../store/attention';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { usePutAwayOps } from '../store/putAway';
import { projectLabel } from '../store/selectors';
import { EMPTY_TERMINALS } from '../store/store';
import { Button, Dialog, IconButton } from '../ui';
import { askCloseTerminals } from './closeMany';
import { askPutAwayFinished, useOpenNow } from './state';
import { browserRows, chatRows, finishedChats, panelTerminals, type OpenNowRow } from './model';

/*
 * ticket 598 (2): ONE list per project of everything it has open: Browser tabs, terminals, running dev servers and chats, each with its idle
 * age where the app has one (never a guessed 0). Reached from the project menu (More ▸ Open now…) and ⌘K. Closing here is the same close
 * as everywhere: browser tabs close (and Undo restores them), terminals and chats ask first with the count.
 */

const C = CLOSE_MANY.copy;

function useBrowserTabs(projectId: string | null): BrowserTab[] {
  const [tabs, setTabs] = useState<BrowserTab[]>([]);
  useEffect(() => {
    if (!projectId) { setTabs([]); return undefined; }
    try { return preload().browser.onState(projectId, (s) => setTabs(s.tabs)); } catch { return undefined; }
  }, [projectId]);
  return tabs;
}

const ageWords = (r: OpenNowRow): string => (r.idleMs === null || r.ageKind === 'none' ? C.ageNone : r.ageKind === 'loaded' ? C.loaded(formatAge(r.idleMs)) : C.idle(formatAge(r.idleMs)));

function Section({ title, count, action, children, kind }: { title: string; count: number; action?: React.ReactNode; children: React.ReactNode; kind: string }) {
  if (count === 0) return null;
  return (
    <section data-open-now-section={kind} data-count={count} className="flex flex-col gap-1">
      <header className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title} · {count}</h3>
        {action}
      </header>
      <ul className="flex flex-col">{children}</ul>
    </section>
  );
}

function Row({ icon, label, age, state, onGo, onClose, closeLabel, goLabel }: { icon: React.ReactNode; label: string; age: string; state?: string | null; onGo(): void; onClose?: (() => void) | undefined; closeLabel: string; goLabel: string }) {
  return (
    <li className="flex items-center gap-2 rounded-md px-1 py-0.5 text-sm hover:bg-hover" data-open-now-row>
      <span className="shrink-0 text-muted-foreground">{icon}</span>
      <button type="button" className="min-w-0 flex-1 truncate text-left" title={label} aria-label={`${goLabel}: ${label}`} onClick={onGo}>{label}</button>
      {state ? <span className="shrink-0 text-xs text-muted-foreground">{state}</span> : null}
      <span className="shrink-0 text-xs text-muted-foreground" data-open-now-age>{age}</span>
      {onClose ? <IconButton label={`${closeLabel}: ${label}`} size="xs" variant="ghost-muted" onClick={onClose}><X /></IconButton> : <span className="size-control-xs shrink-0" aria-hidden />}
    </li>
  );
}

function ChatRow({ r, onGo }: { r: OpenNowRow; onGo(): void }) {
  const attention = useChatAttention(r.id);
  const put = usePutAwayOps();
  const word = ATTENTION_STATE.states[attention.state].word;
  return <Row icon={<MessageSquare className="size-icon-sm" />} label={r.label} age={ageWords(r)} state={word || null} onGo={onGo} goLabel={C.openRow}
    closeLabel={C.putAwayRow} onClose={r.closable ? () => put.at(r.id, null) : undefined} />;
}

/** The dialog; mounted once in the App. */
export function OpenNowDialog() {
  const { projectId, close } = useOpenNow();
  const client = useClient();
  const store = useIdxStore();
  const actions = useActions();
  const project = useIdx((s) => (projectId ? s.projects[projectId] : undefined));
  const tabs = useBrowserTabs(projectId);
  const servers = useDevServers(projectId ?? '');
  const termTabs = useIdx((s) => (projectId ? (s.terminals[projectId] ?? EMPTY_TERMINALS) : EMPTY_TERMINALS));
  const sessions = useIdx((s) => s.sessions);
  const snoozes = useIdx((s) => s.snoozes);
  const attention = useIdx((s) => s.attention);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const permissions = useIdx((s) => s.permissions);
  const active = useIdx((s) => s.activeSessionByProject);
  const doneBtn = useRef<HTMLButtonElement>(null);
  // The clock is read when the lists change, not on every render.
  const now = useMemo(() => Date.now(), [tabs, sessions, projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  const facts = { sessions, attention, permissions, pendingArchive, snoozes, activeSessionByProject: active, terminals: { [projectId ?? '']: termTabs } };
  const browser = useMemo(() => browserRows(tabs, BROWSER_LOAD.bar.newTab, now), [tabs, now]);
  const chats = useMemo(() => (projectId ? chatRows(facts as never, projectId, now) : []), [sessions, snoozes, attention, permissions, pendingArchive, active, projectId, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const finished = useMemo(() => (projectId ? finishedChats(facts as never, projectId) : []), [sessions, snoozes, attention, permissions, pendingArchive, active, projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  const panelTabs = useMemo(() => panelTerminals({ terminals: { [projectId ?? '']: termTabs } }, projectId ?? ''), [termTabs, projectId]);
  const projectName = project ? projectLabel(project) : '';
  const labels = terminalLabels(panelTabs, projectName || 'Shell', (id) => sessions[id]?.kind);
  if (!projectId || !project) return null;
  const total = browser.length + panelTabs.length + servers.length + chats.length;
  const go = (fn: () => void) => { close(); fn(); };
  const closeBrowser = (ids: string[]) => { for (const id of ids) preload().browser.closeTab(projectId, id); };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }} initialFocusRef={doneBtn} title={C.openNowTitle(projectName)} description={C.openNowNote}>
      <div className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto p-4" data-open-now data-open-now-total={total}>
        {total === 0 ? <p className="text-sm text-muted-foreground">{C.empty}</p> : null}
        <Section kind="browser" title={C.sections.browser} count={browser.length}
          action={browser.length > 1 ? <Button size="sm" variant="ghost" onClick={() => closeBrowser(browser.map((r) => r.id))}>{C.closeAllIn(browser.length)}</Button> : undefined}>
          {browser.map((r) => <Row key={r.id} icon={<Globe className="size-icon-sm" />} label={r.label} age={ageWords(r)} goLabel={C.openRow} closeLabel={C.closeRow}
            onGo={() => go(() => { preload().browser.selectTab(projectId, r.id); store.setState({ rightPanel: { open: true, tab: 'browser' } }); })} onClose={() => closeBrowser([r.id])} />)}
        </Section>
        <Section kind="terminals" title={C.sections.terminals} count={panelTabs.length}
          action={panelTabs.length > 1 ? <Button size="sm" variant="ghost" onClick={() => { void askCloseTerminals(client, projectId, panelTabs.map((t) => t.id)); }}>{C.closeAllIn(panelTabs.length)}</Button> : undefined}>
          {panelTabs.map((t, i) => <Row key={t.id} icon={<SquareTerminal className="size-icon-sm" />} label={labels[i] ?? 'Terminal'} age={C.ageNone} goLabel={C.openRow} closeLabel={C.closeRow}
            onGo={() => go(() => actions.showTerminal(projectId, t.id))} onClose={() => { void askCloseTerminals(client, projectId, [t.id]); }} />)}
        </Section>
        <Section kind="servers" title={C.sections.servers} count={servers.length}>
          {servers.map((s) => <Row key={s.url} icon={<Server className="size-icon-sm" />} label={`${hostPort(s.url)} · ${s.process}`} age={C.serverAge} goLabel={C.openRow} closeLabel={C.closeRow}
            onGo={() => go(() => actions.openUrlInPanel(projectId, s.url))} />)}
        </Section>
        <Section kind="chats" title={C.sections.chats} count={chats.length}
          action={finished.length > 1 ? <Button size="sm" variant="ghost" onClick={() => { askPutAwayFinished(finished.map((x) => x.id), projectId); }}>{C.putAwayAllFinished(finished.length)}</Button> : undefined}>
          {chats.map((r) => <ChatRow key={r.id} r={r} onGo={() => go(() => void actions.openChat(projectId, r.id))} />)}
        </Section>
        <div className="flex justify-end"><Button ref={doneBtn} variant="outline" onClick={close}>{C.done}</Button></div>
      </div>
    </Dialog>
  );
}
