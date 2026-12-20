import { CHAT_FORK, CLI_MARK } from '#config';
import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import type { ModelInfo, Profile } from '../host/rpc';
import { errorMessage } from '../lib/useAsync';
import type { Actions } from '../store/actions';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import type { IdxStore } from '../store/store';
import { isAntigravity } from '../store/profiles';
import { useSessionActions } from '../store/sessionActions';
import { Button, Dialog, Radio, RadioGroup, Select, toast } from '../ui';

/**
 * ticket 460 A3: Fork to another CLI. Pick the CLI (by account) and a model; the host builds the hand-off pack (record lines with their
 * sources, the last turns word for word, the transcript path; no model summary) and a NEW chat draft opens in the same project on that
 * account with the pack in the message box. Nothing is created or sent until Enter (ticket 423 draft rule); the first send links the new
 * chat and this one both ways. Claude to Claude offers the native Fork instead (the whole history).
 */
/**
 * Ticket 1660: `open(id, { handoff: true, profileId })` is the account-switch confirm's cheaper path: the pack hand-off even for a Claude
 * target (a fresh chat with the recorded summary, not the whole history), with that account picked.
 */
export const useForkTo = create<{ sessionId: string | null; handoff: boolean; profileId: string | null; open(sessionId: string, opts?: { handoff?: boolean; profileId?: string }): void; close(): void }>((set) => ({
  sessionId: null,
  handoff: false,
  profileId: null,
  open: (sessionId, opts) => set({ sessionId, handoff: opts?.handoff === true, profileId: opts?.profileId ?? null }),
  close: () => set({ sessionId: null, handoff: false, profileId: null }),
}));

/** The accounts a chat can be handed to: every chat-view account (Antigravity runs only in a terminal: no box to put a pack in). */
/** Ticket 1387: a hand-off never goes to an agent that is switched off or not installed. */
export const forkTargets = (profiles: readonly Profile[]): Profile[] => profiles.filter((p) => !isAntigravity(p) && p.available !== false);
const cliName = (provider: string): string => CLI_MARK.names[provider as keyof typeof CLI_MARK.names] ?? provider;

/** Opens the fork draft: the parent's project, a New chat on `profileId` (and `model`), the pack in the box, the link marked for the first send. */
export async function startFork(client: { call: (m: 'context.pack', p: { chatId: string; before?: string }) => Promise<{ text: string }> }, actions: Actions, store: IdxStore, parentId: string, profileId: string, model: string | null,
  /** start again from an earlier message: only the turns before `before`, then `then` (that message's words) after the pack. */
  from?: { before: string; then: string }): Promise<boolean> {
  const parent = store.getState().sessions[parentId];
  if (!parent) return false;
  const pack = await client.call('context.pack', { chatId: parentId, ...(from ? { before: from.before } : {}) });
  // ticket 1857: the pack goes in as ONE chip ("Pasted text"), sent with the first message; the box holds only the person's own words (empty here, or the message restarted from).
  const text = from && from.then.trim() ? from.then : '';
  await actions.openChat(parent.projectId, parentId);
  await actions.newSession();
  if (store.getState().draft.profileId !== profileId) actions.setDraftProfile(profileId, { remember: false });
  if (model) store.setState((s) => ({ draft: { ...s.draft, model } }));
  store.setState((s) => ({
    forkPending: { projectId: parent.projectId, parentId },
    composerPut: { key: parent.projectId, text, pasted: [pack.text], nonce: (s.composerPut?.nonce ?? 0) + 1 },
    composerFocus: s.composerFocus + 1,
  }));
  return true;
}

export function ForkToCli() {
  const sessionId = useForkTo((s) => s.sessionId);
  const close = useForkTo((s) => s.close);
  const handoff = useForkTo((s) => s.handoff);
  const preferred = useForkTo((s) => s.profileId);
  const client = useClient();
  const actions = useActions();
  const sa = useSessionActions();
  const store = useIdxStore();
  const parent = useIdx((s) => (sessionId ? s.sessions[sessionId] : undefined));
  const profiles = useIdx((s) => s.profiles);
  const targets = useMemo(() => forkTargets(profiles), [profiles]);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [model, setModel] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const C = CHAT_FORK.copy;
  // The first account of another CLI is picked by default; the dialog opens fresh each time.
  useEffect(() => {
    if (!sessionId || !parent) return;
    const other = (preferred ? targets.find((p) => p.id === preferred) : undefined) ?? targets.find((p) => p.provider !== parent.kind) ?? targets[0];
    setProfileId(other?.id ?? null); setModel(''); setBusy(false);
  }, [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let live = true;
    setModels(null); setModel('');
    if (profileId) client.call('account.models', { id: profileId }).then((r) => { if (live) setModels(r.models); }, () => { if (live) setModels([]); });
    return () => { live = false; };
  }, [client, profileId]);
  const target = targets.find((p) => p.id === profileId);
  const native = !handoff && parent?.kind === 'claude' && target?.provider === 'claude';
  const done = (): void => { setBusy(false); close(); };
  const go = async (): Promise<void> => {
    if (!sessionId || !target) return;
    setBusy(true);
    try {
      if (native) { await sa.forkSession(sessionId); done(); return; }
      await startFork(client, actions, store, sessionId, target.id, model || null);
      done();
    } catch (e) {
      setBusy(false);
      toast({ title: C.failed, description: errorMessage(e), tone: 'error' });
    }
  };
  return (
    <Dialog open={sessionId !== null} onOpenChange={(o) => { if (!o) done(); }} title={C.title} description={C.intro} initialFocusRef={confirmRef}>
      <form data-fork-to className="flex flex-col gap-3 p-4" onSubmit={(e) => { e.preventDefault(); void go(); }}>
        {targets.length === 0 ? <p className="text-sm text-muted-foreground">{C.noAccounts}</p> : (
          <RadioGroup label={C.account} className="gap-1">
            {targets.map((p) => (
              <label key={p.id} data-fork-account={p.id} data-fork-cli={p.provider} className="flex items-center gap-2 text-sm text-foreground">
                <Radio value={p.id} checked={profileId === p.id} onChange={() => setProfileId(p.id)} />
                <span className="min-w-0 truncate">{cliName(p.provider)} · {p.label}</span>
              </label>
            ))}
          </RadioGroup>
        )}
        {native ? <p data-fork-native className="text-sm text-muted-foreground">{C.claudeNative}</p> : target ? (
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">{C.model}</span>
            <Select testId="fork-model" label={C.model} value={model} onValueChange={setModel} disabled={models === null} loading={models === null} className="min-w-48"
              emptyText={C.modelsLoading}
              options={[{ id: '', label: models === null ? C.modelsLoading : C.modelDefault }, ...(models ?? []).filter((m) => !m.isDefault).map((m) => ({ id: m.value, label: m.displayName }))]} />
          </label>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={done}>{C.cancel}</Button>
          <Button ref={confirmRef} type="submit" data-fork-confirm disabled={!target || busy}>{native ? C.useNative : C.confirm}</Button>
        </div>
      </form>
    </Dialog>
  );
}
