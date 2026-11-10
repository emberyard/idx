import { HOME_PAGE } from '@idx/protocol/config-home';
import { SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { shortcutInfo } from '#config';
import { useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { HoldAllow } from '../chat/HoldAllow';
import { ReasonBox } from '../chat/PermissionCard';
import { focusIsIdle, guardKeyboard, refocusCard, useArmed } from '../chat/cardFocus';
import { isEditableTarget } from '../lib/dom';
import type { Permission } from '../host/rpc';
import { useActions } from '../store/context';
import { Button, Kbd, StatusGlyph } from '../ui';
import { askText, consequence, editStat, riskTier, riskWord } from './inboxModel';
import { PERMISSION_ANSWER } from '#config';

/*
 * STUB until lane A (`approval/ApprovalCard.tsx`, variant "row") is merged. Same props, same testids, same fixed slots (Deny, then Allow or
 * Review, right-aligned). It has none of lane A's friction (no undo window, no medium confirm): Allow answers at once, High asks for the
 * hold. Deleted when the real card is wired in `NeedsRow.tsx`.
 */
const KEY_ALLOW = shortcutInfo('permission.allow').keys[0] ?? '';
const KEY_DENY = shortcutInfo('permission.deny').keys[0] ?? '';

export function RowAnswer({ permission, active, lines }: { permission: Permission; variant: 'row'; active: boolean; enter?: boolean; lines: number }) {
  const actions = useActions();
  const tier = riskTier(permission);
  const [review, setReview] = useState(false);
  const [note, setNote] = useState(false);
  const [open, setOpen] = useState(false);
  const armed = useArmed(permission.id);
  const ref = useRef<HTMLDivElement>(null);
  const answer = (d: 'allow' | 'deny', extra?: { message?: string }): void => { void actions.answerPermission(permission.sessionId, permission.id, d, extra); };
  const allow = (): void => { if (tier === 'high') setReview(true); else answer('allow'); };
  const live = useRef({ allow, review });
  live.current = { allow, review };
  useEffect(() => {
    if (!active) return;
    const h = (e: KeyboardEvent): void => {
      if (!armed() || e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target)) return;
      if (!focusIsIdle() && !(e.target instanceof Element && e.target.closest('[data-home-page]'))) return;
      if (e.key === KEY_ALLOW && !live.current.review) { e.preventDefault(); live.current.allow(); }
      else if (e.key === KEY_DENY) { e.preventDefault(); answer('deny'); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, permission.id]);
  const why = consequence(permission);
  const text = askText(permission);
  const edit = editStat(permission.input);
  const clamp = lines <= 1 ? 'line-clamp-1' : 'line-clamp-2';
  return (
    <div ref={ref} data-testid="approval-card" data-variant="row" data-risk={tier} data-stub className="flex flex-col gap-1.5">
      <div className="flex min-w-0 items-center gap-2">
        <span data-testid="risk-chip" data-tier={tier} className={cn('inline-flex shrink-0 items-center gap-1.5 text-xs font-medium', tier === 'high' ? 'text-error-foreground' : tier === 'medium' ? 'text-attn-needs-foreground' : 'text-muted-foreground')}>
          <StatusGlyph kind={tier === 'high' ? 'approval-serious' : tier === 'medium' ? 'approval' : 'approval-safe'} label={riskWord(tier)} />{riskWord(tier)}
        </span>
        {why ? <span data-testid="risk-reason" className={cn('min-w-0 flex-1 truncate text-sm', tier === 'high' ? 'text-error-foreground' : 'text-muted-foreground')} title={why}>{why}</span> : null}
      </div>
      <p data-testid="row-ask" className={cn('whitespace-pre-wrap break-words font-mono text-xs text-foreground', open || review ? '' : clamp)}>
        {text}{edit ? <span className="ml-2 text-muted-foreground">{`+${edit.add} −${edit.del}`}</span> : null}
      </p>
      {text.split('\n').length > lines || text.length > lines * HOME_PAGE.commandCharsPerLine ? (
        <button type="button" onClick={() => setOpen((v) => !v)} className="self-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">{open ? 'Show less' : 'Show all'}</button>
      ) : null}
      {review ? <p data-serious-title className="text-sm font-medium text-error-foreground">{SERIOUS_APPROVAL.copy.title}</p> : null}
      <div data-permission-actions className="flex items-center justify-between gap-2">
        {note ? <span /> : <button type="button" onClick={() => setNote(true)} className="text-xs text-muted-foreground hover:text-foreground">{HOME_PAGE.copy.denyNote}</button>}
        <span className="flex items-center gap-2">
          <Button size="sm" variant="secondary" data-testid="approval-deny" title={`Deny  ${KEY_DENY}`} onClick={guardKeyboard(armed, () => answer('deny'))}>Deny <Kbd keys={KEY_DENY} /></Button>
          {tier === 'high' ? (review ? <span data-testid="approval-hold"><HoldAllow armed={armed} onDone={() => answer('allow')} /></span> : (
            <Button size="sm" variant="outline" data-testid="approval-review" title={`${SERIOUS_APPROVAL.copy.review}  ${KEY_ALLOW}`} className="border-error/70 text-error-foreground hover:bg-error-surface" onClick={guardKeyboard(armed, () => setReview(true))}>{SERIOUS_APPROVAL.copy.review} <Kbd keys={KEY_ALLOW} /></Button>
          )) : <Button size="sm" data-testid="approval-allow" title={`Allow  ${KEY_ALLOW}`} onClick={guardKeyboard(armed, () => answer('allow'))}>Allow <Kbd keys={KEY_ALLOW} tone="on-primary" /></Button>}
        </span>
      </div>
      {note ? (
        <ReasonBox label="Why?" placeholder="Tell it why, or what to do instead" submitLabel="Deny" onSubmit={(t) => answer('deny', { message: `${PERMISSION_ANSWER.denyReasonPrefix}\n${t.trim()}` })}
          onClose={() => { setNote(false); refocusCard(ref.current); }} />
      ) : null}
    </div>
  );
}
