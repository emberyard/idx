import { CHAT_INFO } from '#config';
import { FileCode, FileText, Image as ImageIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useChatRoster } from '../agentruns/useRoster';
import { detailsMemory } from '../details/detailsMemory';
import { useChatTimeline } from '../details/useChatItems';
import { compactTime, plainWhen } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { Button, Truncate } from '../ui';
import { chatOutputs, type OutputKind } from './outputs';
import { shownPath } from './paths';
import { useCapped } from './shared';

const ICON: Record<OutputKind, typeof FileText> = { report: FileText, picture: ImageIcon, changed: FileCode };
/** More rows than the helper list: every file counts. */
const CAP = 8;

/** Every report, picture and changed file of this chat and its helpers, newest first: type icon, short name, who made it, when. */
export function OutputsTab({ sessionId }: { sessionId: string }) {
  const actions = useActions();
  const items = useChatTimeline(sessionId);
  const root = useIdx((s) => { const pid = s.sessions[sessionId]?.projectId; return pid ? s.projects[pid]?.path ?? '' : ''; });
  const { board } = useChatRoster(sessionId);
  const workers = board && !board.child ? board.rows : undefined;
  const rows = useMemo(() => chatOutputs(items, root, workers ?? []), [items, root, workers]);
  const now = useNow(60_000);
  const capped = useCapped(rows, CAP);
  const T = CHAT_INFO.outputsTab;
  if (rows.length === 0) return <p data-testid="info-outputs-empty" className="py-1 type-meta text-subtle-foreground">{T.none}</p>;
  const open = (path: string) => { detailsMemory.open(sessionId, { kind: 'file', id: path }); actions.openPanel('details'); };
  return (
    <div className="flex flex-col">
      <p className="pb-1 type-meta text-muted-foreground">{T.lead}</p>
      <ul data-info-outputs className="flex flex-col">
        {capped.shown.map((r) => {
          const shown = shownPath(r.path, root);
          const Icon = ICON[r.kind];
          const who = r.by ?? T.thisChat;
          return (
            <li key={r.path}>
              <Button variant="quiet" size="sm" data-output={shown.name} data-output-kind={r.kind} aria-label={CHAT_INFO.outputs.open(shown.name)} title={shown.hover} onClick={() => open(r.path)}
                className="h-auto w-full justify-start gap-2.5 py-1.5 font-normal text-muted-foreground hover:text-foreground">
                <span aria-hidden className="inline-grid size-icon-sm shrink-0 place-items-center text-subtle-foreground [&_svg]:size-icon-sm"><Icon /></span>
                <span className="flex min-w-0 flex-1 flex-col items-start text-left">
                  <Truncate text={shown.name} full={shown.hover ? `${shown.name} · ${shown.hover}` : undefined} className="min-w-0 max-w-full text-foreground" />
                  <span data-output-meta className="type-caption text-subtle-foreground">{T.kinds[r.kind]} {'·'} {who}</span>
                </span>
                {r.at !== null ? <span title={plainWhen(r.at, now)} className="shrink-0 type-caption tabular-nums text-subtle-foreground">{compactTime(r.at, now).replace(/^Today /, '')}</span> : null}
              </Button>
            </li>
          );
        })}
      </ul>
      {capped.hidden > 0 ? <div><Button size="sm" variant="quiet" data-outputs-show-all aria-expanded={capped.all} onClick={capped.toggle}>{capped.all ? CHAT_INFO.tabs.showLess : CHAT_INFO.tabs.showAll(rows.length)}</Button></div> : null}
      <p className="pt-1 type-caption text-subtle-foreground">{T.pathNote}</p>
    </div>
  );
}
