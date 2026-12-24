import { REVIEW, SHIP_UI } from '@idx/protocol/config-review';
import type { PrPlan } from '@idx/protocol/schemas';
import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { cn } from '../lib/cn';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { Button, Check, Input, Select, Skeleton, Tooltip } from '../ui';
import { SheetShell } from './CommitSheet';
import { isProtectedBranch, shipCommands, titleHasKey } from './model';
import { ShipConfirm } from './ShipConfirm';
import { isPlanRefusal } from './planRefusal';
import { closeSheet, refreshShip, replan, useShipUi } from './shipStore';
import { once, useReleaseOnce } from './useOnce';
import { setPr } from './usePr';
import { AutoText } from './AutoText';

const S = REVIEW.copy.ship;

const lsGet = (k: string): string | null => { try { return window.localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string): void => { try { window.localStorage.setItem(k, v); } catch { /* private window */ } };

/** gh's own words, mapped to the spec's: missing, signed out, a rejected push, else the first 300 characters. */
export function describeShipError(e: unknown): string {
  const m = errorMessage(e);
  if (/not installed|ENOENT|command not found/i.test(m)) return S.ghMissing;
  if (/not signed in|not logged in|gh auth login|authentication/i.test(m)) return S.ghSignedOut;
  if (/rejected|non-fast-forward|fetch first|remote contains work/i.test(m)) return S.rejected;
  return S.ghError(m);
}

/**
 * ticket 1166 (lane E, spec section 5.4): the Ship sheet, from `pr.plan`. It shows exactly what leaves this Mac before anything does: the remote with
 * its full address and visibility, the branch, the base, the commits, the title and the description. The answer row is the approval card's
 * (`ShipConfirm`): the first press unfolds "This sends to <repo> on GitHub:" with the two exact commands, the second runs them; a public repository
 * is High (Review, then hold). Force-push and a push to a protected branch are not offered: there is no control for either here.
 * Nothing runs from Enter in the title field.
 */
export function ShipSheet({ sessionId }: { sessionId: string }) {
  const client = useClient();
  const { planNonce } = useShipUi(sessionId);
  const key = `ship:${sessionId}:${planNonce}`;
  const plan = useAsync(() => once(key, () => client.call('pr.plan', { sessionId })), [client, sessionId, planNonce]);
  useReleaseOnce(key);
  if (plan.status === 'error') return <SheetShell testid="ship-sheet" label={SHIP_UI.shipSheet}><p role="alert" className="text-sm text-error-foreground">{SHIP_UI.planFailed}: {plan.error}</p><Button size="sm" variant="secondary" onClick={plan.retry}>{SHIP_UI.retry}</Button></SheetShell>;
  if (!plan.data) return <SheetShell testid="ship-sheet" label={SHIP_UI.shipSheet}><div aria-busy className="flex flex-col gap-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-4 w-2/3" /><p className="type-caption text-muted-foreground">{SHIP_UI.loading}</p></div></SheetShell>;
  return <Body sessionId={sessionId} plan={plan.data} />;
}

function Body({ sessionId, plan }: { sessionId: string; plan: PrPlan }) {
  const client = useClient();
  const projectId = useIdx((s) => s.sessions[sessionId]?.projectId ?? '');
  const baseKey = `ship:base:${projectId}`;
  const draftKey = `ship:draft:${projectId}`;
  const remembered = lsGet(baseKey);
  // ticket 1934: a field shows what the plan says until the person changes it, so a re-read plan never leaves an older plan's words behind.
  // Another branch is other work: what was typed or ticked for the last one is dropped.
  const [typed, setTyped] = useState<{ base?: string; head?: string; title?: string; body?: string; noKey?: boolean }>({});
  const [draft, setDraft] = useState(lsGet(draftKey) === null ? plan.draft : lsGet(draftKey) === '1');
  const [planHead, setPlanHead] = useState(plan.head);
  if (planHead !== plan.head) { setPlanHead(plan.head); setTyped({}); }
  const openPr = plan.openPr;
  const base = typed.base ?? (remembered !== null && plan.bases.includes(remembered) ? remembered : plan.base);
  const head = typed.head ?? plan.head;
  const title = typed.title ?? (plan.key && !titleHasKey(plan.title) ? `${plan.key} ${plan.title}` : plan.title);
  const body = typed.body ?? plan.body;
  const noKey = typed.noKey === true;
  const type = (patch: typeof typed): void => setTyped((t) => ({ ...t, ...patch }));
  const visibility = plan.visibility;
  const isPublic = visibility === 'public';
  const keyFound = plan.key !== null || titleHasKey(title);
  const needKey = openPr === undefined && !keyFound && !noKey;
  const protectedHead = isProtectedBranch(head, head === base ? head : null);
  const blocked: string | null = protectedHead ? SHIP_UI.protectedHead(head)
    : openPr !== undefined ? (plan.pushed ? S.prHasBranch(openPr) : null)
    : title.trim() === '' ? SHIP_UI.title : plan.commits.length === 0 ? SHIP_UI.commitsNone : needKey ? SHIP_UI_KEY : null;
  const commands = shipCommands({ head, base, title: title.trim(), draft, pushed: plan.pushed, openPr });
  const actionWord = openPr !== undefined ? S.pushToPr(openPr) : plan.pushed ? S.openPr : S.push;
  const renamed = head !== plan.head;
  const [renameError, setRenameError] = useState<string | null>(null);
  const [showCommands, setShowCommands] = useState(false);
  const remoteName = plan.repo && !/^file:|^https?:\/\/127\.|^https?:\/\/localhost/i.test(plan.repo) ? plan.repo : null;

  const create = async (): Promise<void> => {
    let pr;
    try {
      pr = await client.call('pr.create', { sessionId, base, title: title.trim(), body, draft, ...(noKey && !keyFound ? { allowNoKey: true } : {}), ...(isPublic ? { confirmPublic: true } : {}), ...(plan.token ? { planToken: plan.token } : {}) });
    } catch (e) {
      const m = errorMessage(e);
      if (isPlanRefusal(m)) replan(sessionId, m);
      throw e;
    }
    setPr(client, sessionId, pr);
    lsSet(baseKey, base);
    lsSet(draftKey, draft ? '1' : '0');
  };
  const rename = async (): Promise<void> => {
    setRenameError(null);
    try { const r = await client.call('git.renameBranch', { sessionId, name: head.trim() }); type({ head: r.branch }); refreshShip(sessionId); } catch (e) { setRenameError(errorMessage(e)); }
  };

  return (
    <SheetShell testid="ship-sheet" label={SHIP_UI.shipSheet}>
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <h3 className="card-title">{SHIP_UI.shipSheet}</h3>
        <span data-testid="ship-repo" className="min-w-0 truncate type-meta text-muted-foreground">
          {plan.repo} · <span data-testid="ship-visibility" data-visibility={visibility} className={cn(isPublic && 'font-medium text-error-foreground')}>{isPublic ? S.public : visibility === 'private' ? S.private : SHIP_UI.internalRepo}</span>
        </span>
      </div>
      <dl className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-x-3 gap-y-4 text-sm">
        <dt className="text-muted-foreground">{SHIP_UI.remote}</dt>
        <Tooltip bare label={remoteName ? plan.url : ''}><dd data-testid="ship-remote" className="min-w-0 truncate border border-transparent px-3 type-code" aria-description={remoteName ? plan.url : undefined}>{remoteName ? `origin (${remoteName})` : 'origin'}</dd></Tooltip>
        <dt className="text-muted-foreground">{SHIP_UI.head}</dt>
        <dd className="flex min-w-0 items-center gap-2">
          {plan.pushed ? <span data-testid="ship-head" className="min-w-0 truncate border border-transparent px-3 type-code">{head}</span> : (
            <>
              <Input data-testid="ship-head" aria-label={SHIP_UI.head} value={head} className="min-w-0 flex-1 type-code" onChange={(e) => type({ head: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
              {renamed ? <Button size="sm" variant="secondary" data-testid="ship-rename" onClick={() => void rename()}>{REVIEW.copy.sheet.renameBranch}</Button> : null}
            </>
          )}
        </dd>
        {openPr !== undefined ? null : (
          <>
            <dt className="text-muted-foreground">{SHIP_UI.base}</dt>
            <dd className="relative min-w-0">
              <Select testId="ship-base" label={SHIP_UI.base} value={base} onValueChange={(v) => type({ base: v })} emptyText={SHIP_UI.base} triggerClassName="type-code"
                options={(plan.bases.includes(base) ? plan.bases : [base, ...plan.bases]).map((b) => ({ id: b, label: b }))} />
            </dd>
          </>
        )}
      </dl>
      {renameError ? <p role="alert" className="text-sm text-error-foreground">{renameError}</p> : null}

      <div className="flex flex-col gap-1">
        <span className="type-meta text-muted-foreground">{SHIP_UI.commits}</span>
        {plan.commits.length === 0 ? <p data-testid="ship-no-commits" className="text-sm text-muted-foreground">{SHIP_UI.commitsNone}</p> : (
          <ul data-testid="ship-commits" className="flex max-h-40 flex-col overflow-y-auto type-code">
            {plan.commits.map((c) => <li key={c.sha} data-testid="ship-commit" className="flex min-h-row-slim min-w-0 gap-2"><span className="shrink-0 text-muted-foreground">{c.sha.slice(0, 7)}</span><span className="min-w-0 truncate">{c.subject}</span></li>)}
          </ul>
        )}
      </div>

      {openPr !== undefined ? null : (
        <div className="flex flex-col gap-1">
          <label htmlFor={`pr-title-${sessionId}`} className="flex items-center justify-between type-meta text-muted-foreground">
            <span>{SHIP_UI.title}</span>
            {needKey ? <span data-testid="ship-no-key" className="inline-flex items-center gap-1 text-attn-text"><TriangleAlert aria-hidden className="size-icon-sm" />{S.noKey}</span> : null}
          </label>
          <Input id={`pr-title-${sessionId}`} data-testid="ship-title" value={title} onChange={(e) => type({ title: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
          {!keyFound ? (
            <>
              <p data-testid="ship-key-hint" className="type-meta text-muted-foreground">{S.keyHint}</p>
              <label className="flex items-center gap-2 text-sm"><Check checked={noKey} onChange={(e) => type({ noKey: e.target.checked })} data-testid="ship-allow-no-key" aria-label={S.openWithoutKey} /><span>{S.openWithoutKey}</span></label>
            </>
          ) : null}
          <label htmlFor={`pr-body-${sessionId}`} className="mt-1 type-meta text-muted-foreground">{SHIP_UI.body}</label>
          <AutoText id={`pr-body-${sessionId}`} data-testid="ship-body" value={body} onChange={(e) => type({ body: e.target.value })} />
          <label className="mt-1 flex items-center gap-2 text-sm"><Check checked={draft} onChange={(e) => setDraft(e.target.checked)} data-testid="ship-draft" aria-label={S.draft} /><span>{S.draft}</span></label>
        </div>
      )}

      {blocked && blocked !== SHIP_UI_KEY ? <p data-testid="ship-blocked" role="status" className="type-meta text-muted-foreground">{blocked}</p> : null}

      {/* One confirm: the sheet is it. What the second press used to unfold is on the sheet (a public repository keeps its Review and hold, which unfold it). */}
      <div data-testid="ship-detail" className="flex flex-col gap-2 text-sm">
        <Button variant="quiet" size="sm" data-testid="ship-show-commands" aria-expanded={showCommands} onClick={() => setShowCommands((v) => !v)} className="w-fit">{showCommands ? 'Hide commands' : 'Show commands'}</Button>
        {showCommands ? (
          <>
            <p data-testid="ship-sends">{S.sends(plan.repo)}</p>
            <pre data-testid="ship-commands" className="overflow-x-auto whitespace-pre-wrap rounded-md border border-well-border bg-well px-3 py-2 type-code text-well-foreground">{commands.join('\n')}</pre>
            {plan.pushed ? null : <p className="type-caption text-muted-foreground">{REVIEW.copy.sheet.pushCannotUndo}</p>}
          </>
        ) : null}
      </div>
      <ShipConfirm nested sheetConfirms id={`ship:${sessionId}`} sessionId={sessionId} action="open-pr" ctx={{ 'public-repo': isPublic }} headline={`${actionWord}?`}
        label={actionWord} disabled={blocked !== null || renamed} describeError={describeShipError}
        {...(isPublic ? { consequence: SHIP_UI.publicWarn(plan.repo) } : {})}
        detail={showCommands ? (
          <div className="flex flex-col gap-2 text-sm">
            <p data-testid="ship-sends-hold">{S.sends(plan.repo)}</p>
            <pre data-testid="ship-commands-hold" className="overflow-x-auto whitespace-pre-wrap rounded-md border border-well-border bg-well px-3 py-2 type-code text-well-foreground">{commands.join('\n')}</pre>
          </div>
        ) : null}
        onConfirm={create} onNotNow={() => closeSheet(sessionId)} onDone={() => { closeSheet(sessionId); refreshShip(sessionId); }}>
        <p className="mt-1 min-w-0 break-words text-sm text-muted-foreground">{openPr === undefined ? `${head} → ${base}` : head} · {plan.repo}</p>
      </ShipConfirm>
    </SheetShell>
  );
}

const SHIP_UI_KEY = `${S.noKey}. ${SHIP_UI.keyTitleHint}`;
