import { END_OF_TURN } from '#config';
import { Truncate } from '../ui';
import { Fold } from '../ui/Fold';
import { useSimpler } from '../store/labs';
import { InlineMarkdown, stripInlineMarkdown } from './inlineMarkdown';
import type { ProblemStep, TurnSummary } from './turnSummary';

const C = END_OF_TURN.copy;

/** The line is the rendered markdown. Hover names the readable text, and only while that line is cut off. */
function SummaryLine({ text, className }: { text: string; className?: string }) {
  return (
    <Truncate text={stripInlineMarkdown(text)} {...(className !== undefined ? { className } : {})}>
      <InlineMarkdown text={text} />
    </Truncate>
  );
}

function Section({ name, heading, children }: { name: string; heading: string; children: React.ReactNode }) {
  return (
    <section data-summary-part={name} aria-label={heading} className="flex min-w-0 flex-col gap-0.5">
      <h4 className="group-label text-muted-foreground">{heading}</h4>
      {children}
    </section>
  );
}

function Problems({ name, heading, steps }: { name: 'fixed' | 'failed'; heading: string; steps: ProblemStep[] }) {
  const shown = steps.slice(0, END_OF_TURN.maxProblems);
  return (
    <Section name={name} heading={heading}>
      <ul className="text-xs">
        {shown.map((s) => (
          <li key={s.id} data-problem={s.id} className="flex min-w-0 flex-col py-0.5">
            <SummaryLine text={s.label} className="font-mono" />
            {s.reason ? <SummaryLine text={s.reason} className="text-muted-foreground" /> : null}
          </li>
        ))}
      </ul>
      {steps.length > shown.length ? <p className="text-xs text-muted-foreground">{C.problemsMore(steps.length - shown.length)}</p> : null}
    </Section>
  );
}

/** ticket 737 (Simpler layout): the summary's parts without its own card, for the chat recap (one card for "where this chat stands"). */
export function TurnSummaryParts({ summary }: { summary: TurnSummary }) {
  const { fixed, failed, running } = summary;
  return (
    <div data-turn-summary data-in-recap className="flex flex-col gap-2">
      {failed.length > 0 ? <Problems name="failed" heading={C.failed(failed.length)} steps={failed} /> : null}
      {fixed.length > 0 ? <Problems name="fixed" heading={C.fixed(fixed.length)} steps={fixed} /> : null}
      {running.length > 0 ? (
        <Section name="running" heading={C.running(running.length)}>
          <ul className="text-xs">
            {running.slice(0, END_OF_TURN.maxProblems).map((j) => <li key={j.id} data-running-job={j.id} className="min-w-0 py-0.5"><Truncate text={j.title} className="block" /></li>)}
          </ul>
          {running.length > END_OF_TURN.maxProblems ? <p className="text-xs text-muted-foreground">{C.runningMore(running.length - END_OF_TURN.maxProblems)}</p> : null}
        </Section>
      ) : null}
    </div>
  );
}

/** A summary row of the transcript: its own card, or (Simpler layout) nothing: the recap at the end shows the latest one. */
export function SummaryRow({ id, summary }: { id: string; summary: TurnSummary }) {
  const simpler = useSimpler();
  return simpler ? null : <TurnSummaryCard id={id} summary={summary} />;
}

/**
 * ticket 402: the end of a long turn in one glance, in the same card shape as the changed-files card (which alone lists the files, ticket 577). Each part appears only when the
 * CLI reported something for it (see `summariseTurn`); the whole card folds from its header and remembers how.
 */
export function TurnSummaryCard({ id, summary }: { id: string; summary: TurnSummary }) {
  const { fixed, failed, running } = summary;
  return (
    <section aria-label={C.title} data-turn-summary className="transcript-card border-border bg-card">
      <Fold id={id} defaultOpen label={<span className="text-xs font-normal text-muted-foreground">{C.title}</span>} headerClassName="h-control px-3"
        panelClassName="flex flex-col gap-2 px-3 pb-3">
        {failed.length > 0 ? <Problems name="failed" heading={C.failed(failed.length)} steps={failed} /> : null}
        {fixed.length > 0 ? <Problems name="fixed" heading={C.fixed(fixed.length)} steps={fixed} /> : null}
        {running.length > 0 ? (
          <Section name="running" heading={C.running(running.length)}>
            <ul className="text-xs">
              {running.slice(0, END_OF_TURN.maxProblems).map((j) => <li key={j.id} data-running-job={j.id} className="min-w-0 py-0.5"><Truncate text={j.title} className="block" /></li>)}
            </ul>
            {running.length > END_OF_TURN.maxProblems ? <p className="text-xs text-muted-foreground">{C.runningMore(running.length - END_OF_TURN.maxProblems)}</p> : null}
          </Section>
        ) : null}
      </Fold>
    </section>
  );
}
