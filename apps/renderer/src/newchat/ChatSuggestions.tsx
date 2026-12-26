import { RENDERER, SUGGEST, WORDS } from '#config';
import { Clock } from 'lucide-react';
import type { ChatSuggestion } from '@idx/protocol/schemas';
import { useEffect, useState } from 'react';
import { formatAge } from '../lib/format';
import type { Actions } from '../store/actions';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import type { IdxStore } from '../store/store';
import { COMPOSER_CLEAR_EVENT, useNewChatText } from '../store/newChatText';
import { stripInlineMarkdown } from '../chat/inlineMarkdown';
import { placeOf, selectActiveSessionId, sessionLabel } from '../store/selectors';
import { usePrefs } from '../theme/prefs';
import { Button, DropdownMenu, Tooltip } from '../ui';
import type { MenuEntry } from '../ui/DropdownMenu';

/**
 * ticket 705 O2: while the person types in New chat, up to 3 recent chats that look like the same work (same ticket key, same branch, or
 * several of the same words; host `session.suggest`) are one quiet chip on the place line. Suggest only: nothing happens unless a row of
 * its list is chosen. Choosing one empties this box and sends the text to that chat; ignoring it starts a fresh chat as usual.
 */

export async function continueInChat(actions: Actions, store: IdxStore, s: Pick<ChatSuggestion, 'sessionId' | 'projectId'>, draftKey: string, text: string): Promise<void> {
  window.dispatchEvent(new CustomEvent(COMPOSER_CLEAR_EVENT, { detail: draftKey }));
  await actions.openChat(s.projectId, s.sessionId);
  if (selectActiveSessionId(store.getState()) === s.sessionId) {
    window.dispatchEvent(new CustomEvent(RENDERER.ownSendEvent, { detail: s.sessionId }));
    await actions.send({ text, attachments: [], mode: 'send' });
    return;
  }
  // The chat opened in another window: the text waits in that chat's box there is no way to reach from here, so keep it in its draft.
  store.setState((st) => ({ composerPut: { key: s.sessionId, text, nonce: (st.composerPut?.nonce ?? 0) + 1 } }));
}

export function ChatSuggestions() {
  const client = useClient();
  const store = useIdxStore();
  const actions = useActions();
  const on = usePrefs((p) => p.newChatSuggest);
  const projectId = useIdx((s) => s.activeProjectId);
  const draftKey = projectId ?? '';
  const live = useNewChatText();
  const text = live.key === draftKey ? live.text.trim() : '';
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const [hits, setHits] = useState<ChatSuggestion[]>([]);
  useEffect(() => {
    if (!on || text.length < SUGGEST.minWordChars) { setHits([]); return; }
    let alive = true;
    const t = window.setTimeout(() => {
      client.call('session.suggest', { text: text.slice(0, SUGGEST.maxTextChars), projectId: projectId ?? null }).then((r) => { if (alive) setHits(r); }, () => { if (alive) setHits([]); });
    }, SUGGEST.debounceMs);
    return () => { alive = false; window.clearTimeout(t); };
  }, [on, text, projectId, client]);
  const shown = hits.filter((h) => sessions[h.sessionId] && !sessions[h.sessionId]!.archived);
  if (!on || text === '' || shown.length === 0) return null;
  const blocked = live.attachments > 0;
  const now = Date.now();
  const first = shown[0]!;
  const title = (h: ChatSuggestion) => stripInlineMarkdown(sessionLabel(sessions[h.sessionId]!));
  // A press only opens the list: the words go nowhere until a row that says "Continue" is picked.
  const entries: MenuEntry[] = [
    { kind: 'label', id: 'head', label: SUGGEST.copy.heading },
    ...shown.map((h): MenuEntry => {
      const where = projectId ? '' : ` · ${placeOf(projects[h.projectId])}`;
      return {
        kind: 'item', id: h.sessionId, label: SUGGEST.copy.chip(title(h)), disabled: blocked,
        description: blocked ? SUGGEST.copy.attachmentsBlock : `${SUGGEST.copy.tier[h.tier]}: ${h.matched.join(', ')} · ${formatAge(now - h.lastAt)}${where}`,
        onSelect: () => { void continueInChat(actions, store, h, draftKey, live.text); },
      };
    }),
    { kind: 'label', id: 'help', label: SUGGEST.copy.chipHelp },
  ];
  return (
    <DropdownMenu label={SUGGEST.copy.heading} side="bottom" align="end" entries={entries} trigger={(p) => (
      <Tooltip label={WORDS.newChat.pastHelp(title(first), formatAge(now - first.lastAt))} className="min-w-0">
        <Button variant="ghost" size="sm" look="text" {...p} data-chat-suggestions className="min-w-0 gap-1.5 px-2 text-meta text-muted-foreground [&_svg]:size-icon-sm">
          <Clock aria-hidden className="size-icon-sm shrink-0" />
          <span className="min-w-0 truncate">{WORDS.newChat.pastLikeThis(shown.length)}</span>
        </Button>
      </Tooltip>
    )} />
  );
}
