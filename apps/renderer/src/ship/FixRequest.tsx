import { useState } from 'react';
import { SentText } from '../chat/SentText';
import { FoldToggle } from '../ui';

/** The text `pr.sendFailure` sends starts with this line (`REVIEW.copy.failureReport`); nothing else the owner types does. */
export const isFixRequest = (text: string): boolean => /^The pull request checks failed\. PR #\d+ /.test(text);

/**
 * the failed-checks message the Send failure to agent button sends. In the transcript it is ONE line ("Fix request sent · PR 894, 1 of 2 checks"),
 * with the exact text a click away, so three sends do not put three 11-line machine messages in the chat. Nothing about what is sent changes.
 */
export function FixRequestText({ text }: { text: string }) {
  const pr = /^The pull request checks failed\. PR (#\d+)/.exec(text)?.[1] ?? '';
  const of = /Failed checks \((\d+) of (\d+)\)/.exec(text);
  const [open, setOpen] = useState(false);
  return (
    <div data-testid="fix-request" data-open={open || undefined}>
      <FoldToggle open={open} onToggle={() => setOpen((v) => !v)} className="type-meta text-foreground">
        <span>Fix request sent</span>
        <span className="text-muted-foreground">{`· ${pr}${of ? `, ${of[1]} of ${of[2]} checks` : ''}`}</span>
      </FoldToggle>
      {open ? <div className="mt-2"><SentText text={text} /></div> : null}
    </div>
  );
}
