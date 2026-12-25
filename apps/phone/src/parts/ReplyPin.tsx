import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Permission } from '@idx/protocol/schemas';
import { questionsOf, requestDetail } from '../steps';
import { RiskChip } from '../kit';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { ToolActions, RiskPill, riskFor } from './Approve';
import { askerOf, contextOf, requestTitle } from './requestTitle';
import { usePhone } from '../store';

/**
 * IDX-1592 area 1: while the on-screen keyboard is up and the person replies in free text instead of answering, the request is not
 * lost behind the keys. A question keeps its words above the message box. A tool request keeps one line of risk and command, the
 * "nothing is allowed yet" note, and Deny one tap away. Ticket 2012: the line can cut the command, so there is no Allow here: Review
 * puts the keys away and shows the full card. A plan or a form keeps its title only.
 */
export function ReplyPin({ p, sessionId, onReview }: { p: Permission; sessionId: string; onReview: () => void }) {
  const session = usePhone((s) => s.sessions[sessionId]);
  const question = p.isQuestion ? questionsOf(p.input)[0]?.question : undefined;
  const title = requestTitle(p);
  if (question || p.isQuestion || p.tool === 'ExitPlanMode' || p.elicitation) {
    return (
      <div className="reply-pin" data-testid="reply-pin" data-kind={p.isQuestion ? 'question' : 'other'}>
        <p className="reply-pin-kicker">{askerOf(session)} · <RiskChip risk="quiet">{p.isQuestion ? PHONE_WORDS.risk.question : PHONE_WORDS.risk.plan}</RiskChip></p>
        <p className="reply-pin-title" data-testid="reply-pin-title" dir="auto">{question ?? title}</p>
      </div>
    );
  }
  const ctx = contextOf(p);
  const risk = riskFor(p, ctx);
  const command = (requestDetail(p.input) ?? p.description ?? title).split('\n')[0] ?? title;
  return (
    <div className="reply-pin" data-testid="reply-pin" data-kind="tool">
      <p className="reply-pin-line"><RiskPill risk={risk} /><code className="reply-pin-command" data-testid="reply-pin-command" dir="ltr">{command}</code></p>
      <p className="reply-pin-note">{PHONE_WEB.copy.composer.replyingInstead}</p>
      <ToolActions p={p} sessionId={sessionId} variant="chat" ctx={ctx} drawn={false} onReview={onReview} />
    </div>
  );
}

