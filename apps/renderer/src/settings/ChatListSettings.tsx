import { CHAT_LIST, resolveChatListOlderDays, resolveChatListPerProject } from '#config';
import { usePrefs } from '../theme/prefs';
import { PrefRow } from './BrowserSettings';

const whole = (v: string, resolve: (n: number) => number): boolean => /^\d+$/.test(v.trim()) && resolve(Number(v)) === Number(v);

/** ticket 563, Settings ▸ General ▸ Sidebar chats: how many chats a project lists and when a chat folds into "N older chats", each with its default and Reset. */
export function ChatListSettings() {
  const C = CHAT_LIST.copy;
  const perProject = usePrefs((p) => p.chatListPerProject);
  const olderDays = usePrefs((p) => p.chatListOlderDays);
  const update = usePrefs((p) => p.update);
  const { perProject: pp, olderDays: od } = CHAT_LIST.limits;
  return (
    <>
      <PrefRow label={C.perProjectLabel} help={C.perProjectHelp} value={perProject === null ? null : String(perProject)} placeholder={String(CHAT_LIST.perProject)} invalid={C.invalid(pp.min, pp.max)} resetLabel={C.reset}
        check={(v) => whole(v, resolveChatListPerProject)} onCommit={(v) => update({ chatListPerProject: v === '' || Number(v) === CHAT_LIST.perProject ? null : Number(v) })} onReset={() => update({ chatListPerProject: null })} />
      <PrefRow label={C.olderLabel} help={C.olderHelp} value={olderDays === null ? null : String(olderDays)} placeholder={String(CHAT_LIST.olderDays)} invalid={C.invalid(od.min, od.max)} resetLabel={C.reset}
        check={(v) => whole(v, resolveChatListOlderDays)} onCommit={(v) => update({ chatListOlderDays: v === '' || Number(v) === CHAT_LIST.olderDays ? null : Number(v) })} onReset={() => update({ chatListOlderDays: null })} />
    </>
  );
}
