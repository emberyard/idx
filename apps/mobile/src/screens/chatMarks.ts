import { useMemo } from 'react';
import { needsYou, unreadIds, workingChats } from '@idx/phone-core';
import { ATTENTION_STATE, WORDS } from '@idx/protocol/config';
import type { Session } from '@idx/protocol/schemas';
import { useNeedsFacts } from '../attention';
import { useReview } from '../review';
import { useApp } from '../store';

export interface Mark { detail?: string; detailTone?: 'needs' | 'error' | 'running' | 'new' }

/** A chat's one mark, the same on every list: it failed, it waits for him, it works, or it answered and he has not looked. */
export function useMarks(): (x: Session) => Mark {
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const projects = useApp((x) => x.projects);
  const snoozes = useApp((x) => x.snoozes);
  const links = useReview((x) => x.links);
  const facts = useNeedsFacts();
  return useMemo(() => {
    const state = { sessions, attention, projects, snoozes };
    const needs = new Map(needsYou(state, facts).map((r) => [r.session.id, r.item.kind]));
    const working = new Set(workingChats(state, links).map((r) => r.session.id));
    const unread = unreadIds(state);
    return (x) => (needs.get(x.id) === 'error' ? { detail: WORDS.state.failed, detailTone: 'error' }
      : needs.has(x.id) ? { detail: ATTENTION_STATE.states.needs_you.word, detailTone: 'needs' }
        : working.has(x.id) || x.status === 'working' ? { detail: ATTENTION_STATE.states.running.word, detailTone: 'running' }
          : unread.has(x.id) ? { detail: ATTENTION_STATE.states.new_reply.word, detailTone: 'new' } : {});
  }, [sessions, attention, projects, snoozes, links, facts]);
}
