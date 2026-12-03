import { CHAT_INFO, DETAILS } from '#config';
import { Copy } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Facts, Keys } from '../agentruns/AgentsRoster';
import { isActive, type RosterEntry } from '../agentruns/roster';
import { ReasonBox } from '../agentruns/ReasonBox';
import { runResult } from '../agentruns/runs';
import { ChatLinksProvider } from '../chat/ChatLinks';
import { DetailLevelContext, useChatDetailLevel } from '../chat/detailLevel';
import { LazyMarkdown as Markdown } from '../chat/LazyMarkdown';
import { liveStepText, ProjectRootContext } from '../chat/ToolStep';
import { Entry } from '../chat/WorkRow';
import { agentIdentity } from '../details/agentFacts';
import { copyText } from '../lib/clipboard';
import { useIdx } from '../store/context';
import { Button } from '../ui';
import { FoldScopeContext } from '../ui/Fold';

const D = CHAT_INFO.work.detail;

function Part({ label, action, children, ...rest }: { label: string; action?: ReactNode; children: ReactNode } & Record<`data-${string}`, string | undefined>) {
  return (
    <div {...rest} className="flex min-w-0 flex-col gap-0.5">
      <div className="flex items-center justify-between gap-2 type-caption text-muted-foreground"><span>{label}</span>{action}</div>
      {children}
    </div>
  );
}

/**
 * ticket 1600: the detail of ONE row of the Work list, open in place under the row (never another panel). In order: why it did not finish, what it was
 * asked, what it did (the row's facts and keys, its last lines, and every step on one click), its result (copyable), and its jobs. A Worker row's detail
 * is its last line and result; its actions sit in the row. `jobs` are drawn by the list (they are its own rows).
 */
export function RowDetail({ e, jobs, sessionId, projectId, at }: { e: RosterEntry; jobs: ReactNode[]; sessionId: string; projectId: string; at: number }) {
  const [all, setAll] = useState(false);
  const run = e.run;
  const project = useIdx((s) => s.projects[projectId]);
  const { level } = useChatDetailLevel(sessionId);
  const steps = run ? run.item.steps : [];
  const tools = steps.filter((s) => s.kind === 'tool');
  const last = tools.slice(-3).map((s) => (s.kind === 'tool' ? liveStepText(s.call) : ''));
  const prompt = run ? agentIdentity(run.item).prompt : '';
  const result = run ? runResult(run) : (e.worker?.result?.text ?? null);
  const working = isActive(e.state);
  return (
    <FoldScopeContext.Provider value={sessionId}>
      <DetailLevelContext.Provider value={level}>
        <ProjectRootContext.Provider value={project?.path ?? ''}>
          <ChatLinksProvider projectId={projectId} root={project?.path ?? ''}>
            <div data-work-detail={e.key} className="mt-1 flex min-w-0 flex-col gap-2.5 rounded-lg bg-overlay-hover px-3 py-2.5 type-meta text-foreground">
              {run ? <ReasonBox run={run} sessionId={sessionId} /> : null}
              {prompt ? <Part label={D.asked} data-work-asked=""><p data-testid="agent-prompt" className="line-clamp-3 whitespace-pre-wrap wrap-anywhere text-muted-foreground">{prompt}</p></Part> : null}
              <Part label={D.did} data-work-did=""
                action={steps.length > 0 ? <Button size="sm" variant="quiet" look="text" data-work-steps-toggle aria-expanded={all} onClick={() => setAll((v) => !v)}>{all ? D.hideSteps : D.allSteps(steps.length)}</Button> : undefined}>
                <Facts e={e} at={at} />
                <Keys e={e} projectId={projectId} chat={sessionId} />
              </Part>
              {all && run ? <div data-testid="agent-steps" className="flex flex-col">{steps.map((s, i) => <Entry key={i} entry={s} live={run.item.live} now={0} foldId={`${run.item.id}:thinking:${i}`} />)}</div>
                : last.length > 0 ? <Part label={D.last} data-work-last=""><ul className="flex flex-col">{last.map((t, i) => <li key={i} className="min-w-0 truncate font-mono text-muted-foreground">{t}</li>)}</ul></Part>
                : e.worker?.lastLine ? <Part label={D.last} data-work-last=""><p className="min-w-0 truncate font-mono text-muted-foreground">{e.worker.lastLine}</p></Part> : null}
              {result ? (
                <Part label={D.result} data-work-result="" action={<Button size="sm" variant="quiet" onClick={() => void copyText(result, 'the result')}><Copy />{DETAILS.copy.copyResult}</Button>}>
                  <div data-testid="agent-result" className="type-ui text-foreground"><Markdown text={result} /></div>
                </Part>
              ) : working ? <p className="text-muted-foreground">{D.noResult}</p> : null}
              {jobs.length > 0 ? <ul data-helper-jobs-list className="flex flex-col">{jobs}</ul> : null}
            </div>
          </ChatLinksProvider>
        </ProjectRootContext.Provider>
      </DetailLevelContext.Provider>
    </FoldScopeContext.Provider>
  );
}
