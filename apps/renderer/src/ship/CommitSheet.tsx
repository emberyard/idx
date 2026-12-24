import { REVIEW, SHIP_UI } from '@idx/protocol/config-review';
import type { CommitPlan, CommitPlanFile, SecretFinding } from '@idx/protocol/schemas';
import { CircleAlert, ShieldAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { cn } from '../lib/cn';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Button, Check, Input, Radio, Skeleton, Tooltip, Truncate } from '../ui';
import { ShipConfirm } from './ShipConfirm';
import { isPlanRefusal } from './planRefusal';
import { closeSheet, refreshShip, replan, setCommitted, useShipUi } from './shipStore';
import { once, useReleaseOnce } from './useOnce';
import { branchSlug } from './model';
import { AutoText } from './AutoText';
import { DiffCounts } from './DiffCounts';

const S = REVIEW.copy.sheet;

/** A file row's tags, in the spec's words. */
function Tags({ f, secret }: { f: CommitPlanFile; secret: boolean }) {
  // ticket 1183 (R2-38/39): one plain-sans word per row (never several chips in mono). A secret finding marks the row itself, in the one red of the sheet.
  const t: string[] = [];
  if (!f.fromChat) t.push(REVIEW.copy.notFromChat);
  // Hunks to accept exist only in a tracked file this chat changed. "Not from this chat" and "Untracked" already say all there is to say about the rest.
  if (f.fromChat && !f.untracked && f.unreviewed > 0) t.push(REVIEW.copy.notReviewed(f.unreviewed));
  if (f.untracked) t.push(REVIEW.copy.untracked);
  return (
    <>
      {secret ? <span data-testid="commit-secret-mark" className="inline-flex shrink-0 items-center gap-1 font-sans type-caption text-danger-text"><CircleAlert aria-hidden className="size-icon-sm" />{S.secretWord}</span> : null}
      {t.length > 0 ? <span data-testid="commit-tag" className="min-w-0 max-w-[40%] truncate font-sans type-caption text-muted-foreground">{t.join(' · ')}</span> : null}
    </>
  );
}

const letter = (f: CommitPlanFile): string => REVIEW.copy.status[f.status].letter;

/**
 * ticket 1166 (lane E, spec section 5.1): the Commit sheet. It is the review: the branch, every changed file in the folder with a tick (only the files this
 * chat changed start ticked; untracked files from elsewhere never do), the secret check, the message, then the answer row. The answer row is the
 * approval card's (`ShipConfirm`): Low = one press; Medium (a protected branch) = confirm, press again; High (a secret finding) = Review, then hold.
 * Nothing is committed from Enter in a field, and only the ticked paths are sent.
 */
export function CommitSheet({ sessionId }: { sessionId: string }) {
  const client = useClient();
  const { planNonce } = useShipUi(sessionId);
  const key = `commit:${sessionId}:${planNonce}`;
  const plan = useAsync(() => once(key, () => client.call('git.commitPlan', { sessionId })), [client, sessionId, planNonce]);
  useReleaseOnce(key);
  if (plan.status === 'error') return <SheetShell><p role="alert" className="text-sm text-error-foreground">{SHIP_UI.planFailed}: {plan.error}</p><Button size="sm" variant="secondary" onClick={plan.retry}>{SHIP_UI.retry}</Button></SheetShell>;
  if (!plan.data) return <SheetShell><div aria-busy className="flex flex-col gap-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-4 w-2/3" /><p className="type-caption text-muted-foreground">{SHIP_UI.loading}</p></div></SheetShell>;
  return <SheetBody sessionId={sessionId} plan={plan.data} />;
}

export function SheetShell({ children, testid = 'commit-sheet', label = SHIP_UI.commitSheet }: { children: React.ReactNode; testid?: string; label?: string }) {
  return (
    <section data-testid={testid} aria-label={label} className="flex min-w-0 flex-col gap-4 pt-2">{children}</section>
  );
}

function SheetBody({ sessionId, plan }: { sessionId: string; plan: CommitPlan }) {
  const client = useClient();
  const chatSet = useMemo(() => new Set(plan.files.filter((f) => f.fromChat).map((f) => f.path)), [plan.files]);
  // Accept stages: once anything was accepted in the Changes view, the sheet starts from the files with something accepted (this chat's files only).
  const acceptedSet = useMemo(() => new Set(plan.files.filter((f) => f.fromChat && (f.accepted ?? 0) > 0).map((f) => f.path)), [plan.files]);
  const initial = acceptedSet.size > 0 ? acceptedSet : chatSet;
  const [ticked, setTicked] = useState<ReadonlySet<string>>(initial);
  const protectedBranch = plan.branch.protected;
  const suggested = plan.branch.suggested !== '' ? plan.branch.suggested : `${REVIEW.chatCopyBranchPrefix}${branchSlug(plan.draft.subject) || 'changes'}`;
  // On a protected branch the default is a new branch; committing there anyway is the Medium path.
  const [target, setTarget] = useState<'new' | 'here'>(protectedBranch ? 'new' : 'here');
  // ticket 1934: the name and message show what the plan says until the person types, so a re-read plan never leaves older words behind.
  const [typed, setTyped] = useState<{ newName?: string; subject?: string; body?: string }>({});
  // A plan read again on another branch starts that branch's choice over.
  const [planBranch, setPlanBranch] = useState(plan.branch.name);
  if (planBranch !== plan.branch.name) {
    setPlanBranch(plan.branch.name);
    setTarget(protectedBranch ? 'new' : 'here');
    setTicked(initial);
    setTyped({});
  }
  const newName = typed.newName ?? suggested;
  const subject = typed.subject ?? plan.draft.subject;
  const type = (patch: typeof typed): void => setTyped((t) => ({ ...t, ...patch }));
  const onProtected = protectedBranch && target === 'here';
  const asNew = protectedBranch && target === 'new';
  const findings: SecretFinding[] = plan.secrets.filter((f) => ticked.has(f.path));
  const chosen = plan.files.filter((f) => ticked.has(f.path));
  const nameBad = asNew && (newName.trim() === '' || !REVIEW.allow.git.branchPattern.test(newName.trim()));
  const blocked: string | null = plan.files.length === 0 || chosen.length === 0 ? SHIP_UI.noFilesTicked
    : subject.trim() === '' ? SHIP_UI.messageNeeded
    : !plan.identity ? S.noIdentity
    : asNew && plan.otherWriter !== null ? S.otherWriter(plan.otherWriter)
    : nameBad ? SHIP_UI.newBranchName
    : null;
  const toggle = (p: string): void => setTicked((cur) => { const n = new Set(cur); if (!n.delete(p)) n.add(p); return n; });
  const add = chosen.reduce((n, f) => n + f.add, 0);
  const del = chosen.reduce((n, f) => n + f.del, 0);
  const filesLine = `Files: ${chosen.length} (+${add} −${del})`;
  // The host drafts the line from the files that start ticked. Unticking rewrites that one line and leaves the rest of the message.
  const withFiles = (b: string): string => b.replace(/Files: \d+ \(\+\d+ −\d+\)/, filesLine);
  const body = typed.body ?? withFiles(plan.draft.body);
  useEffect(() => { setTyped((t) => (t.body === undefined ? t : { ...t, body: withFiles(t.body) })); }, [filesLine]);
  const branchLine = protectedBranch ? S.branchProtected(plan.branch.name) : plan.branch.name.startsWith(REVIEW.chatCopyBranchPrefix) ? S.branchCopy(plan.branch.name) : S.branchPlain(plan.branch.name);
  const targetBranch = asNew ? newName.trim() : plan.branch.name;

  const commit = async (): Promise<void> => {
    let r: { sha: string; branch: string };
    try {
      r = await client.call('git.commit', {
      sessionId, ...(plan.token ? { planToken: plan.token } : {}), paths: chosen.map((f) => f.path), subject: subject.trim(), body,
      ...(asNew ? { newBranch: newName.trim() } : {}),
      ...(onProtected ? { confirmProtected: true } : {}),
      ...(findings.length > 0 ? { secretsReviewed: true } : {}),
      });
    } catch (e) {
      // A refused plan is read again and shown with the reason: never retried on its own.
      const m = errorMessage(e);
      if (isPlanRefusal(m)) replan(sessionId, m);
      throw e;
    }
    setCommitted(sessionId, { sha: r.sha, branch: r.branch }, chosen.map((f) => f.path));
  };
  const describe = (e: unknown): string => {
    const m = errorMessage(e);
    return /hook/i.test(m) ? `${S.hookFailed}\n${m.split('\n').slice(-REVIEW.commit.hookOutputLines).join('\n')}` : m;
  };

  const label = S.commitN(chosen.length);
  const headline = findings.length > 0 ? S.secretsConfirm : S.confirmOnProtected(plan.branch.name);
  return (
    <SheetShell>
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <h3 className="card-title">{SHIP_UI.commitSheet}</h3>
        <Tooltip bare label={branchLine}>
        <span data-testid="commit-branch-line" data-protected={protectedBranch || undefined} className={cn('inline-flex min-w-0 items-center gap-1 type-meta', protectedBranch ? 'font-medium text-foreground' : 'text-muted-foreground')}>
          {protectedBranch ? <ShieldAlert aria-hidden className="size-icon-sm shrink-0" /> : null}<span className="truncate">{branchLine}</span>
        </span>
        </Tooltip>
      </div>

      {protectedBranch ? (
        <fieldset data-testid="commit-branch-choice" className="flex flex-col gap-2">
          <legend className="sr-only">{SHIP_UI.branchChoice}</legend>
          <label className="flex min-w-0 items-center gap-2 text-sm">
            <Radio name={`branch-${sessionId}`} data-testid="commit-target-new" checked={target === 'new'} onChange={() => setTarget('new')} />
            <span className="shrink-0">{S.newBranch}</span>
            <Input aria-label={SHIP_UI.newBranchName} data-testid="commit-new-branch" value={newName} disabled={target !== 'new'} className="min-w-0 flex-1 type-code"
              onChange={(e) => type({ newName: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
          </label>
          <label className="flex min-w-0 items-center gap-2 text-sm">
            <Radio name={`branch-${sessionId}`} data-testid="commit-target-here" checked={target === 'here'} onChange={() => setTarget('here')} />
            <span>{S.commitOn(plan.branch.name)}</span>
          </label>
        </fieldset>
      ) : null}

      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2 type-meta text-muted-foreground">
          <span>{SHIP_UI.files}</span>
          <span className="flex gap-3">
            <Button variant="quiet" size="sm" data-testid="commit-tick-all"  onClick={() => setTicked(new Set(plan.files.map((f) => f.path)))}>{S.tickAll}</Button>
            {acceptedSet.size > 0 ? <Button variant="quiet" size="sm" data-testid="commit-tick-accepted" onClick={() => setTicked(new Set(acceptedSet))}>{S.onlyAccepted(acceptedSet.size)}</Button> : null}
            <Button variant="quiet" size="sm" data-testid="commit-tick-chat"  onClick={() => setTicked(new Set(chatSet))}>{S.onlyThisChat}</Button>
          </span>
        </div>
        {plan.files.length === 0 ? <p data-testid="commit-nothing" className="text-sm text-muted-foreground">{REVIEW.copy.nothingToCommit}</p> : (
          <ul data-testid="commit-files" className="flex max-h-64 flex-col overflow-y-auto">
            {plan.files.map((f) => (
              <li key={f.path} data-testid="commit-file" data-path={f.path} data-ticked={ticked.has(f.path)} className="flex min-h-row-slim min-w-0 items-center gap-2 type-code">
                <Check checked={ticked.has(f.path)} onChange={() => toggle(f.path)} aria-label={f.path} data-testid="commit-tick" />
                <Tooltip bare label={REVIEW.copy.status[f.status].word}><span aria-hidden className="w-3 shrink-0 text-center text-muted-foreground">{letter(f)}</span></Tooltip>
                <Truncate text={f.path} className="flex-1 text-foreground" />
                <Tags f={f} secret={findings.some((x) => x.path === f.path)} />
                <DiffCounts add={f.add} del={f.del} />
              </li>
            ))}
          </ul>
        )}
      </div>

      {findings.length > 0 ? (
        <div data-testid="commit-secrets" role="alert" className="rounded-md bg-danger-surface p-3">
          <p className="flex items-center gap-1.5 text-sm font-medium text-danger-text"><CircleAlert aria-hidden className="size-icon-sm shrink-0" />{S.secretsTitle}</p>
          <ul className="mt-1 flex flex-col gap-0.5 type-code text-foreground">
            {findings.map((f, i) => <li key={`${f.path}:${f.line}:${i}`} data-testid="commit-secret">{S.secretLine(f.path, f.line, f.kind, f.match)}</li>)}
          </ul>
        </div>
      ) : null}

      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between type-meta text-muted-foreground">
          <label htmlFor={`subject-${sessionId}`}>{S.messageSubject}</label>
          <span data-testid="commit-subject-count" className={cn('tabular-nums', subject.length > REVIEW.commit.subjectMax && 'font-medium text-foreground')}>{S.subjectCount(subject.length, REVIEW.commit.subjectMax)}</span>
        </div>
        <Input id={`subject-${sessionId}`} data-testid="commit-subject" value={subject} onChange={(e) => type({ subject: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
        <label htmlFor={`body-${sessionId}`} className="mt-1 type-meta text-muted-foreground">{S.messageBody}</label>
        <AutoText id={`body-${sessionId}`} data-testid="commit-body" value={body} onChange={(e) => type({ body: e.target.value })} />
      </div>

      {blocked ? <p data-testid="commit-blocked" role="status" className="type-meta text-muted-foreground">{blocked}</p> : null}

      <ShipConfirm nested id={`commit:${sessionId}`} sessionId={sessionId} action="commit" ctx={{ 'protected-branch': onProtected, 'secret-finding': findings.length > 0 }}
        headline={headline} label={label} disabled={blocked !== null} describeError={describe}
        detail={(
          <div className="flex flex-col gap-1 text-sm">
            <ul data-testid="ship-detail-files" className="type-code text-muted-foreground">{chosen.map((f) => <li key={f.path}>{letter(f)} {f.path}</li>)}</ul>
            <p className="type-code text-foreground">{subject}</p>
          </div>
        )}
        notNowLabel={REVIEW.copy.notNow}
        onConfirm={commit} onNotNow={() => closeSheet(sessionId)} onDone={() => { closeSheet(sessionId); refreshShip(sessionId); }}>
        <p className="mt-1 text-sm text-muted-foreground tabular-nums">{S.commitN(chosen.length)} · <DiffCounts add={add} del={del} /> · {targetBranch}</p>
      </ShipConfirm>
    </SheetShell>
  );
}
