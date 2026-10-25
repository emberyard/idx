import { END_OF_TURN } from '#config';
import { useActions, useIdx } from '../store/context';
import { Button } from '../ui';
import { Fold } from '../ui/Fold';
import { projectRelative } from './paths';
import type { ProblemStep, TurnSummary } from './turnSummary';

const C = END_OF_TURN.copy;

function Section({ name, heading, children }: { name: string; heading: string; children: React.ReactNode }) {
  return (
    <section data-summary-part={name} aria-label={heading} className="flex min-w-0 flex-col gap-0.5">
      <h4 className="text-xs font-medium text-muted-foreground">{heading}</h4>
      {children}
    </section>
  );
}

function Problems({ name, heading, steps }: { name: 'fixed' | 'failed'; heading: string; steps: ProblemStep[] }) {
  const shown = steps.slice(0, END_OF_TURN.maxProblems);
  return (
    <Section name={name} heading={heading}>
      <ul className="text-2xs">
        {shown.map((s) => (
          <li key={s.id} data-problem={s.id} className="flex min-w-0 flex-col py-0.5">
            <span className="min-w-0 truncate font-mono" title={s.label}>{s.label}</span>
            {s.reason ? <span className="min-w-0 truncate text-muted-foreground" title={s.reason}>{s.reason}</span> : null}
          </li>
        ))}
      </ul>
      {steps.length > shown.length ? <p className="text-2xs text-muted-foreground">{C.problemsMore(steps.length - shown.length)}</p> : null}
    </Section>
  );
}

/**
 * ticket 402: the end of a long turn in one glance, in the same card shape as the changed-files card. Each part appears only when the
 * CLI reported something for it (see `summariseTurn`); the whole card folds from its header and remembers how.
 */
export function TurnSummaryCard({ sessionId, id, summary }: { sessionId: string; id: string; summary: TurnSummary }) {
  const actions = useActions();
  const root = useIdx((s) => s.projects[s.sessions[sessionId]?.projectId ?? s.activeProjectId ?? '']?.path ?? '');
  const { files, fixed, failed, running } = summary;
  return (
    <section aria-label={C.title} data-turn-summary className="transcript-card border-border bg-card">
      <Fold id={id} defaultOpen label={<span className="text-xs font-medium text-foreground">{C.title}</span>} headerClassName="h-control px-3"
        panelClassName="flex flex-col gap-2 px-3 pb-3">
        {files ? (
          <Section name="files" heading={C.files(files.count)}>
            <p className="flex gap-2 text-2xs tabular-nums"><span className="text-success-foreground">+{files.add}</span><span className="text-error-foreground">−{files.del}</span></p>
            <ul className="text-2xs">
              {files.shown.map((f) => {
                const rel = projectRelative(root, f.path);
                return (
                  <li key={f.path} data-summary-file={rel} className="flex h-control-xs items-center gap-2 font-mono">
                    <span className="min-w-0 flex-1 truncate" title={rel}>{rel}</span>
                    <span className="text-success-foreground tabular-nums">+{f.add}</span>
                    <span className="text-error-foreground tabular-nums">−{f.del}</span>
                  </li>
                );
              })}
            </ul>
            {files.count > files.shown.length ? <p className="text-2xs text-muted-foreground">{C.filesMore(files.count - files.shown.length)}</p> : null}
            {files.diff ? <Button size="xs" variant="outline" className="self-start" onClick={() => actions.openDiff({ sessionId, messageId: files.messageId })}>Open diff</Button> : null}
          </Section>
        ) : null}
        {failed.length > 0 ? <Problems name="failed" heading={C.failed(failed.length)} steps={failed} /> : null}
        {fixed.length > 0 ? <Problems name="fixed" heading={C.fixed(fixed.length)} steps={fixed} /> : null}
        {running.length > 0 ? (
          <Section name="running" heading={C.running(running.length)}>
            <ul className="text-2xs">
              {running.slice(0, END_OF_TURN.maxProblems).map((j) => <li key={j.id} data-running-job={j.id} className="min-w-0 truncate py-0.5" title={j.title}>{j.title}</li>)}
            </ul>
            {running.length > END_OF_TURN.maxProblems ? <p className="text-2xs text-muted-foreground">{C.runningMore(running.length - END_OF_TURN.maxProblems)}</p> : null}
          </Section>
        ) : null}
      </Fold>
    </section>
  );
}
