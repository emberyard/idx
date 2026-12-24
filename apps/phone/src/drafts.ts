import { useCallback, useSyncExternalStore } from 'react';
import { PHONE_CONNECTION } from '@idx/protocol/config-phone-connection';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';

/**
 * Ticket 1961: words typed in a chat and not sent, per chat id, kept in this browser (the iPhone app has its own drafts.ts). Written at
 * once, so words that arrive after the chat was left (a voice note) are kept too.
 */
let drafts: Readonly<Record<string, string>> | null = null;
const listeners = new Set<() => void>();

function all(): Readonly<Record<string, string>> {
  if (drafts) return drafts;
  try {
    const raw = JSON.parse(window.localStorage.getItem(PHONE_WEB.draftsKey) ?? 'null') as unknown;
    drafts = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== '')) : {};
  } catch { drafts = {}; }
  return drafts;
}

function setDraft(key: string, text: string): void {
  if (text === (all()[key] ?? '')) return;
  const { [key]: _old, ...rest } = all();
  // Oldest first, so the cap drops the one not touched for longest.
  drafts = Object.fromEntries(Object.entries(text === '' ? rest : { ...rest, [key]: text }).slice(-PHONE_CONNECTION.drafts.max));
  try {
    if (Object.keys(drafts).length === 0) window.localStorage.removeItem(PHONE_WEB.draftsKey);
    else window.localStorage.setItem(PHONE_WEB.draftsKey, JSON.stringify(drafts));
  } catch { /* private mode or full: kept for this visit */ }
  for (const l of [...listeners]) l();
}

const subscribe = (l: () => void): (() => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** Like `useState('')` for a message box, except that the text is still there after leaving the chat or a reload. */
export function useDraft(key: string): [string, (next: string | ((cur: string) => string)) => void] {
  const text = useSyncExternalStore(subscribe, () => all()[key] ?? '');
  const setText = useCallback((next: string | ((cur: string) => string)) => { setDraft(key, typeof next === 'function' ? next(all()[key] ?? '') : next); }, [key]);
  return [text, setText];
}
