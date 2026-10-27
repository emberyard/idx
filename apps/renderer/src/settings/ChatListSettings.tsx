import { CHAT_IDENTITY, CHAT_LIST, resolveAboutChars, resolveChatListPerProject } from '#config';
import { usePrefs } from '../theme/prefs';
import { PrefRow } from './BrowserSettings';
import { Button, Tabs } from '../ui';
import { Row } from './parts';

const whole = (v: string, resolve: (n: number) => number): boolean => /^\d+$/.test(v.trim()) && resolve(Number(v)) === Number(v);

/** ticket 563, Settings ▸ General ▸ Sidebar chats: how many chats a project lists, with its default and Reset (ticket 617: the "N older chats" day fold is gone). */
export function ChatListSettings() {
  const C = CHAT_LIST.copy;
  const perProject = usePrefs((p) => p.chatListPerProject);
  const aboutLine = usePrefs((p) => p.chatAboutLine);
  const aboutChars = usePrefs((p) => p.chatAboutChars);
  const update = usePrefs((p) => p.update);
  const I = CHAT_IDENTITY.copy;
  const ac = CHAT_IDENTITY.limits.aboutChars;
  const { perProject: pp } = CHAT_LIST.limits;
  return (
    <>
      <PrefRow label={C.perProjectLabel} help={C.perProjectHelp} value={perProject === null ? null : String(perProject)} placeholder={String(CHAT_LIST.perProject)} invalid={C.invalid(pp.min, pp.max)} resetLabel={C.reset}
        check={(v) => whole(v, resolveChatListPerProject)} onCommit={(v) => update({ chatListPerProject: v === '' || Number(v) === CHAT_LIST.perProject ? null : Number(v) })} onReset={() => update({ chatListPerProject: null })} />
      {/* ticket 599 */}
      <Row label={I.settingsLabel} description={I.settingsHelp}>
        <div className="flex items-center gap-2">
          <Tabs label={I.settingsLabel} value={aboutLine === false ? 'off' : 'on'} onValueChange={(v) => update({ chatAboutLine: v === 'off' ? false : null })}
            items={[{ value: 'on', label: I.on }, { value: 'off', label: I.off }]} />
          <Button size="xs" variant="outline" disabled={aboutLine === null} onClick={() => update({ chatAboutLine: null })}>{I.reset}</Button>
        </div>
      </Row>
      <PrefRow label={I.lengthLabel} help={I.lengthHelp} value={aboutChars === null ? null : String(aboutChars)} placeholder={String(CHAT_IDENTITY.aboutChars)} invalid={I.invalid(ac.min, ac.max)} resetLabel={I.reset}
        check={(v) => whole(v, resolveAboutChars)} onCommit={(v) => update({ chatAboutChars: v === '' || Number(v) === CHAT_IDENTITY.aboutChars ? null : Number(v) })} onReset={() => update({ chatAboutChars: null })} />
    </>
  );
}
