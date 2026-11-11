import { ChevronRight } from 'lucide-react';
import { SentText } from '../chat/SentText';

/** The text `pr.sendFailure` sends starts with this line (`REVIEW.copy.failureReport`); nothing else the owner types does. */
export const isFixRequest = (text: string): boolean => /^The pull request checks failed\. PR #\d+ /.test(text);

/**
 * the failed-checks message the Send failure to agent button sends. In the transcript it is ONE line ("Fix request sent · PR 894, 1 of 2 checks"),
 * with the exact text a click away, so three sends do not put three 11-line machine messages in the chat. Nothing about what is sent changes.
 */
export function FixRequestText({ text }: { text: string }) {
  const pr = /^The pull request checks failed\. PR (#\d+)/.exec(text)?.[1] ?? '';
  const of = /Failed checks \((\d+) of (\d+)\)/.exec(text);
  return (
    <details data-testid="fix-request" className="group/fix">
      <summary className="flex cursor-pointer list-none items-center gap-1 type-meta text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-icon-sm shrink-0 text-muted-foreground transition-quick group-open/fix:rotate-90" />
        <span>Fix request sent</span>
        <span className="text-muted-foreground">{`· ${pr}${of ? `, ${of[1]} of ${of[2]} checks` : ''}`}</span>
      </summary>
      <div className="mt-2"><SentText text={text} /></div>
    </details>
  );
}
