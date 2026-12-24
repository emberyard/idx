import { useEffect, useState } from 'react';
import { BRANCH_BADGE, COMPOSER } from '#config';
import { WORKTREE_TASK, branchBadgeText } from '@idx/protocol/config-worktree';
import { useClient, useIdxStore } from '../store/context';
import { cn } from '../lib/cn';
import { Button, Tooltip } from '../ui';

export interface Badge {
  sessionId: string;
  branch: string;
  worktree: boolean;
  dirty: boolean;
  ahead: number | null;
  behind: number | null;
  copy: boolean;
  folder?: string | undefined;
}

const wanted = new Set<string>();
const cache = new Map<string, Badge | null>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let inflight = false;
let subscribers = 0;
let clientNow: ReturnType<typeof useClient> | null = null;

function publish(): void {
  for (const l of listeners) l();
}

function sameBadge(a: Badge | null, b: Badge | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.branch === b.branch && a.worktree === b.worktree && a.dirty === b.dirty && a.ahead === b.ahead && a.behind === b.behind && a.copy === b.copy && a.folder === b.folder;
}

/** One poll for every badge on screen. The interval reads the client that is mounted now, and stops when the last badge leaves. */
function tick(): void {
  const client = clientNow;
  if (!client || inflight || wanted.size === 0) return;
  inflight = true;
  const ids = [...wanted];
  void client.call('branch.badges', { ids }).then((r) => {
    const seen = new Set(r.badges.map((b) => b.sessionId));
    let changed = false;
    for (const id of ids) {
      const next = seen.has(id) ? r.badges.find((b) => b.sessionId === id)! : null;
      const prev = cache.get(id) ?? null;
      if (sameBadge(prev, next)) continue;
      cache.set(id, next);
      changed = true;
    }
    if (changed) publish();
  }).catch(() => undefined).finally(() => { inflight = false; });
}

function usePoller(client: ReturnType<typeof useClient>): void {
  useEffect(() => {
    clientNow = client;
    subscribers += 1;
    tick();
    timer ??= setInterval(tick, WORKTREE_TASK.cacheMs);
    return () => {
      subscribers -= 1;
      if (subscribers <= 0) {
        subscribers = 0;
        if (timer) { clearInterval(timer); timer = null; }
        clientNow = null;
      }
    };
  }, [client]);
}

/** `watch` false (ticket 1915: a sidebar row nobody is pointing at) keeps the last reading and asks for nothing. */
export function useBranchBadge(sessionId: string | null, watch = true): Badge | null {
  const client = useClient();
  const read = () => (sessionId ? cache.get(sessionId) ?? null : null);
  const [badge, setBadge] = useState<Badge | null>(read);
  useEffect(() => {
    const hear = () => setBadge(read());
    hear();
    listeners.add(hear);
    return () => { listeners.delete(hear); };
  }, [sessionId]);
  useEffect(() => {
    if (!watch || !sessionId) return;
    wanted.add(sessionId);
    tick();
    return () => { wanted.delete(sessionId); };
  }, [sessionId, watch]);
  usePoller(client);
  return badge;
}

/** Only the hex tail cut ('idx/1b05…d503'); a box that fits the rest to its width (`MiddleText`) uses this. */
export function shortHexTail(branch: string): string {
  const m = /^(.*?)([0-9a-f]{9,})$/i.exec(branch);
  return m ? `${m[1]}${m[2]!.slice(0, 4)}\u2026${m[2]!.slice(-4)}` : branch;
}

/** ticket 1176 (H1, R9): a long hex tail in a branch or worktree id is cut in the middle ('idx/1b05…d503'); the full text is the hover. */
export function shortBranch(branch: string): string {
  const cut = shortHexTail(branch);
  // ticket 1183 (R2-03): a long name is cut in the MIDDLE ('feat/ticket-12-a…ted-helper'), where an end cut hid the part that tells branches apart; the full name is the hover.
  return cut.length > BRANCH_BADGE.maxChars ? `${cut.slice(0, BRANCH_BADGE.head)}\u2026${cut.slice(-BRANCH_BADGE.tail)}` : cut;
}

/** A chat's app-made working copy: the host says so (`copy`), or the branch is `<project>/<hex id>`. Its raw name is shown nowhere but the "Copy branch name" menu row. */
export const isOwnCopyBranch = (b: { copy: boolean; branch: string }): boolean => b.copy || COMPOSER.ownCopyPattern.test(b.branch);

/** The small branch badge: name, clean or unsaved, ahead and behind. */
export function BranchBadge({ sessionId, className }: { sessionId: string; className?: string }) {
  const badge = useBranchBadge(sessionId);
  if (!badge) return null;
  const text = branchBadgeText(badge);
  const short = branchBadgeText({ ...badge, branch: shortBranch(badge.branch) });
  return (
    <Tooltip label={text} className="max-w-40 shrink-0">
      <span data-branch-badge={sessionId} data-branch={badge.branch} data-dirty={badge.dirty ? '1' : '0'} data-copy={badge.copy ? '1' : '0'}
        aria-description={short !== text ? text : undefined} className={cn('inline-flex h-badge max-w-40 shrink-0 items-center rounded-sm bg-overlay-hover px-1.5 text-xs text-muted-foreground', className)}>
        {/* ticket 1164 (K2): the ellipsis needs a block that truncates; the flex box around it only centres. */}
        <span className="min-w-0 truncate">{short}</span>
      </span>
    </Tooltip>
  );
}

/** Ticket 804: the ready prompt for a copy with merge conflicts ('' when there is none). Shared by the button and the chat menu's row. */
export function useConflictPrompt(sessionId: string): string {
  const client = useClient();
  const badge = useBranchBadge(sessionId);
  const [prompt, setPrompt] = useState('');
  useEffect(() => {
    if (!badge?.copy) { setPrompt(''); return; }
    let live = true;
    let gen = 0;
    // A merge can land while the badge stays dirty, so one fetch at mount would keep an empty prompt.
    // A slower read must not wipe a newer one that already showed the conflicts.
    const tick = () => {
      const mine = ++gen;
      void client.call('worktree.conflicts', { id: sessionId }).then((r) => { if (live && mine === gen) setPrompt(r.files.length > 0 ? r.prompt : ''); }).catch(() => { if (live && mine === gen) setPrompt(''); });
    };
    tick();
    const timer = setInterval(tick, WORKTREE_TASK.cacheMs);
    return () => { live = false; clearInterval(timer); };
  }, [client, sessionId, badge?.copy, badge?.dirty]);
  return prompt;
}

/** Writes the conflict prompt into the message box; never sends it. */
export function usePutConflictPrompt(sessionId: string): (prompt: string) => void {
  const store = useIdxStore();
  return (prompt) => store.setState((s) => ({ composerPut: { key: sessionId, text: prompt, nonce: (s.composerPut?.nonce ?? 0) + 1 }, composerFocus: s.composerFocus + 1 }));
}

/**
 * Ticket 804: a copy with merge conflicts. The button writes the ready prompt into the message box and never sends it.
 */
export function ResolveConflicts({ sessionId, cli }: { sessionId: string; cli: string }) {
  const prompt = useConflictPrompt(sessionId);
  const put = usePutConflictPrompt(sessionId);
  if (!prompt) return null;
  return (
    <Button variant="quiet" size="sm" data-resolve-conflicts={sessionId} onClick={() => put(prompt)} className="inline-flex shrink-0 items-center text-foreground">
      {WORKTREE_TASK.copy.resolveWith(cli)}
    </Button>
  );
}
