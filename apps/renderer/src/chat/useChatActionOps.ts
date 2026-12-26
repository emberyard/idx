import { failToast } from '../ui/Toast';
import { FAIL_TITLE } from '@idx/protocol/config-plain-failure';
import { useCallback } from 'react';
import { askAside } from '../aside/ask';
import { preload } from '../host/preload';
import { useRewind } from '../rewind/rewindStore';
import { useActions, useClient, useIdxStore } from '../store/context';
import { popOutSpecOf, selectActiveSessionId } from '../store/selectors';
import { useSessionActions } from '../store/sessionActions';
import type { ChatActionOps } from './chatActions';
import { useOpenInTerminalConfirm } from './OpenInTerminalConfirm';
import { runLastShell } from './RunShell';
import { lastAnswerMarkdown } from './transcriptMarkdown';
import { useStopChat } from './stopChat';
import { usePutAwayOps } from '../store/putAway';
import { startFork, useForkTo } from './ForkToCli';
import { switcherScope, useSwitcher } from '../composer/switcher/ModelSwitcher';
import { SMART_TITLES } from '@idx/protocol/config';
import { toast } from '../ui';
import { LIMIT_REACHED } from '#config';
import { chatReach } from '../accounts/limit';
import { useAccountMeta } from '../accounts/meta';
import { cappedScopes, continueTargets } from '../accounts/modelLimit';

/**
 * ticket 529: what the chat actions DO, once, for every surface (header, sidebar row, palette, menu bar). A surface adds only what is
 * its own: how Rename starts (inline edit in place) and, in the header and palette, the copy actions. `handoff` is the surface's
 * own "Open in terminal?" heads-up (render its `dialog` next to the menu).
 */
export function useChatActionOps(handoff: Pick<ReturnType<typeof useOpenInTerminalConfirm>, 'confirm'> & Partial<Pick<ReturnType<typeof useOpenInTerminalConfirm>, 'confirmSwitch'>>): (sessionId: string, own: Pick<ChatActionOps, 'rename'> & Partial<ChatActionOps>) => ChatActionOps {
  const actions = useActions();
  const client = useClient();
  const sa = useSessionActions();
  const stopChat = useStopChat();
  const store = useIdxStore();
  const putAway = usePutAwayOps();
  const { confirm } = handoff;
  const confirmSwitch = handoff.confirmSwitch ?? ((_id: string, run: () => void) => run());
  return useCallback((sessionId, own) => {
    const session = () => store.getState().sessions[sessionId];
    return {
      pin: (pinned) => void sa.pinSession(sessionId, pinned),
      fork: () => void sa.forkSession(sessionId),
      // the app's fork for an agent with none: a new chat on the same account and model, the hand-off summary in its box.
      forkSummary: () => {
        const s = session();
        if (!s) return;
        void startFork(client, actions, store, sessionId, s.profileId, s.model ?? null).catch((e: unknown) => failToast(FAIL_TITLE.fork, e));
      },
      // ticket 460 A3: Fork to another CLI opens its dialog (one per window).
      forkTo: () => useForkTo.getState().open(sessionId),
      // ticket 1697: the model picker of this chat, opened on the other agents (the chat comes to the front first when it is not).
      continueElsewhere: () => {
        const s = session();
        if (!s) return;
        void (async () => {
          if (selectActiveSessionId(store.getState()) !== sessionId) await actions.openChat(s.projectId, sessionId);
          useSwitcher.getState().open(switcherScope(sessionId, s.projectId), 'search', null, true);
        })();
      },
      // ticket 1887: the card opens above the chat's own message box, so the chat comes to the front first.
      sideQuestion: () => {
        const s = session();
        if (!s) return;
        void (async () => {
          if (store.getState().view !== 'chat' || selectActiveSessionId(store.getState()) !== sessionId) await actions.openChat(s.projectId, sessionId);
          askAside(client, store.getState(), sessionId);
        })();
      },
      retry: (promptId) => void sa.retryPrompt(sessionId, promptId),
      rewind: () => useRewind.getState().open(sessionId),
      stop: () => void stopChat(sessionId),
      markUnread: () => void actions.markUnread(sessionId),
      // ticket 1753: clear the failed chat's Needs you mark; nothing is deleted.
      dismissError: () => void actions.dismissAttention(sessionId),
      archive: () => void sa.archiveSession(sessionId),
      summarise: () => {
        const C = SMART_TITLES.copy;
        toast({ title: C.summarising });
        void client.call('session.smartSummarise', { id: sessionId }).then((r) => {
          const title = r.status === 'ok' ? C.updated : r.status === 'off' ? C.offNow : r.status === 'capped' ? C.capped : r.status === 'busy' ? C.busy : r.status === 'empty' ? C.nothingYet : C.failed;
          toast({ title, tone: r.status === 'ok' ? 'success' : 'error' });
        }, () => toast({ title: C.failed, tone: 'error' }));
      },
      popOut: () => { const s = session(); if (s) void actions.popOut(popOutSpecOf(s)); },
      dockBack: (viewId) => void (viewId ? actions.dockBack(viewId) : actions.dockBack()),
      goToWindow: (viewId) => void preload().views.focus(viewId),
      // The Chat | Terminal switch: a started chat asks once before the CLI takes it (one writer at a time).
      showTerminal: () => confirmSwitch(sessionId, () => {
        const open = (): void => {
          const s = session();
          if (s?.providerSessionId !== undefined && s.handoff === undefined) confirm(() => void actions.openChatTerminal(sessionId));
          else void actions.openChatTerminal(sessionId);
        };
        // ticket 1661: the terminal starts on the model this chat uses. When that model is at its own cap, the same offer as the limit card comes
        // first (Continue on another model), or Open anyway; the terminal never opens on the capped model without the person seeing it.
        const s = session();
        if (!s || s.kind !== 'claude' || s.handoff !== undefined) { open(); return; }
        const usage = useAccountMeta.getState().usage[s.profileId];
        const reach = chatReach(usage, store.getState().messages[sessionId] ?? [], Date.now(), s.model ?? null, s.profileId);
        if (!reach?.model) { open(); return; }
        const C = LIMIT_REACHED.copy;
        const model = reach.model;
        void client.call('account.models', { id: s.profileId }).catch(() => null).then((res) => {
          const target = continueTargets(res?.models ?? [], cappedScopes(usage, Date.now(), model))[0];
          if (!target) { open(); return; }
          toast({
            title: C.terminalCapped(model), tone: 'attn', durationMs: 20_000,
            action: { label: C.continueOn(target.label), onClick: () => void client.call('session.setModel', { sessionId, model: target.value }).then(open, () => toast({ title: C.continueFailed, tone: 'error' })) },
            secondaryAction: { label: C.terminalAnyway, onClick: open },
          });
        });
      }),
      showChat: () => confirmSwitch(sessionId, () => void actions.returnToChat(sessionId)),
      // ticket 1587 (rename): back to the default name of a CEO or Team Lead chat; the host sends the chat's update.
      useDefaultName: () => void client.call('master.rename', { sessionId, name: null }).catch(() => undefined),
      // ticket 2005: Later hides it until it replies or a time; Show now brings it back.
      later: (preset) => putAway.preset(sessionId, preset),
      bringBack: () => putAway.bringBack(sessionId),
      // ticket 541: ⌥⌘R / the menus: Run the last shell block of the last answer in a project terminal.
      runShell: () => runLastShell(session()?.projectId ?? null, lastAnswerMarkdown(store.getState().messages[sessionId] ?? [])),
      ...own,
    };
  }, [actions, client, confirm, putAway, sa, stopChat, store]);
}
