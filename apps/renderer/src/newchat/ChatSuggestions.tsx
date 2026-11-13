import { RENDERER, SUGGEST } from '#config';
import type { ChatSuggestion } from '@idx/protocol/schemas';
import { useEffect, useState } from 'react';
import { formatAge } from '../lib/format';
import { cn } from '../lib/cn';
import type { Actions } from '../store/actions';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import type { IdxStore } from '../store/store';
import { COMPOSER_CLEAR_EVENT, useNewChatText } from '../store/newChatText';
import { InlineMarkdown, stripInlineMarkdown } from '../chat/inlineMarkdown';
import { placeOf, selectActiveSessionId, sessionLabel } from '../store/selectors';
import { Tooltip } from '../ui';
import { usePrefs } from '../theme/prefs';

/**
 * ticket 705 O2: while the person types in New chat, up to 3 recent chats that look like the same work (same ticket key, same branch, or
 * several of the same words; host `session.suggest`). Suggest only: nothing happens unless a chip is chosen. Choosing one empties this
 * box and sends the text to that chat; ignoring them starts a fresh chat as usual. Words: `SUGGEST.copy`.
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
  return (
    <section aria-label={SUGGEST.copy.heading} data-chat-suggestions className="mx-auto flex w-full max-w-chat-fluid flex-col gap-1.5 px-gutter pt-2">
      <p className="text-xs text-muted-foreground">{SUGGEST.copy.heading}</p>
      <ul className="flex flex-wrap gap-1.5">
        {shown.map((h) => {
          const x = sessions[h.sessionId]!;
          const label = SUGGEST.copy.chip(sessionLabel(x));
          const where = projectId ? '' : ` · ${placeOf(projects[h.projectId])}`;
          const tip = blocked ? SUGGEST.copy.attachmentsBlock : `${SUGGEST.copy.chipHelp}\n${SUGGEST.copy.tier[h.tier]}: ${h.matched.join(', ')}`;
          return (
            <li key={h.sessionId} className="min-w-0 max-w-full">
              <Tooltip label={stripInlineMarkdown(tip)} className="min-w-0 max-w-full">
              <button type="button" data-suggestion={h.sessionId} data-suggestion-tier={h.tier} disabled={blocked}
                aria-label={stripInlineMarkdown(`${label}. ${tip}`)}
                onClick={() => { void continueInChat(actions, store, h, draftKey, live.text); }}
                className={cn('flex min-w-0 max-w-full items-center gap-1.5 rounded-md border border-border bg-popover px-2 py-1 text-left text-xs transition-quick hover:bg-hover',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:text-muted-foreground disabled:opacity-100',
                  h.tier === 'words' ? 'text-muted-foreground' : 'text-foreground')}>
                <span className="min-w-0 truncate"><InlineMarkdown text={label} /></span>
                <span className="shrink-0 text-muted-foreground">{SUGGEST.copy.tier[h.tier]} · {formatAge(now - h.lastAt)}{where}</span>
              </button>
              </Tooltip>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
