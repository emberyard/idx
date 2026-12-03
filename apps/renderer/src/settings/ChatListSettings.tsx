import { CHAT_IDENTITY, CHAT_LABELS, CHAT_LIST, INFO_TABS_LAYOUT, resolveAboutChars, resolveChatListPerProject, resolveChatsSectionShown } from '#config';
import { usePrefs } from '../theme/prefs';
import { PrefRow } from './BrowserSettings';
import { Button, Segmented, Switch } from '../ui';
import { Row } from './parts';
import { isDefaultInfoTabs, resetInfoTabs } from '../info/infoTab';

const whole = (v: string, resolve: (n: number) => number): boolean => /^\d+$/.test(v.trim()) && resolve(Number(v)) === Number(v);

/** ticket 563, Settings ▸ General ▸ Sidebar chats: how many chats a project lists, with its default and Reset (ticket 617: the "N older chats" day fold is gone). */
export function ChatListSettings({ simpler = false }: { /** ticket 737: the about-line rows are gone (one line under each chat, Settings ▸ Chats). */ simpler?: boolean } = {}) {
  const C = CHAT_LIST.copy;
  const perProject = usePrefs((p) => p.chatListPerProject);
  const chatsShown = usePrefs((p) => p.chatsSectionShown);
  const aboutLine = usePrefs((p) => p.chatAboutLine);
  const chatOrder = usePrefs((p) => p.chatOrder);
  const aboutChars = usePrefs((p) => p.chatAboutChars);
  const headerLabels = usePrefs((p) => p.chatHeaderLabels);
  const update = usePrefs((p) => p.update);
  const tabsDefault = usePrefs((p) => isDefaultInfoTabs(p));
  const I = CHAT_IDENTITY.copy;
  const ac = CHAT_IDENTITY.limits.aboutChars;
  const { perProject: pp } = CHAT_LIST.limits;
  return (
    <>
      <PrefRow label={C.perProjectLabel} help={C.perProjectHelp} value={perProject === null ? null : String(perProject)} placeholder={String(CHAT_LIST.perProject)} invalid={C.invalid(pp.min, pp.max)} resetLabel={C.reset}
        check={(v) => whole(v, resolveChatListPerProject)} onCommit={(v) => update({ chatListPerProject: v === '' || Number(v) === CHAT_LIST.perProject ? null : Number(v) })} onReset={() => update({ chatListPerProject: null })} />
      <PrefRow label={C.chatsSectionLabel} help={C.chatsSectionHelp} value={chatsShown === null ? null : String(chatsShown)} placeholder={String(CHAT_LIST.chatsSection.shown)} invalid={C.invalid(CHAT_LIST.limits.chatsSection.min, CHAT_LIST.limits.chatsSection.max)} resetLabel={C.reset}
        check={(v) => whole(v, resolveChatsSectionShown)} onCommit={(v) => update({ chatsSectionShown: v === '' || Number(v) === CHAT_LIST.chatsSection.shown ? null : Number(v) })} onReset={() => update({ chatsSectionShown: null })} />
      {/* ticket 653: the chat order every window starts with (Latest activity by default); Reset goes back to it. */}
      <Row label={C.orderLabel} description={C.orderHelp}>
        <div className="flex items-center gap-2">
          <Button size="xs" variant="secondary" disabled={chatOrder === null} onClick={() => update({ chatOrder: null })}>{C.reset}</Button>
          <Segmented label={C.orderLabel} value={chatOrder ?? CHAT_LIST.defaultSort} onValueChange={(v) => update({ chatOrder: v === CHAT_LIST.defaultSort ? null : v })}
            options={CHAT_LIST.settingsSorts.map((v) => ({ value: v, label: C.orderChoices[v] }))} />
        </div>
      </Row>
      {/* ticket 819: the chips beside the chat name (ticket, branch, area, PR). */}
      <Row label={CHAT_LABELS.copy.settingsLabel} description={CHAT_LABELS.copy.settingsHelp}>
        <div className="flex items-center gap-2">
          <Button size="xs" variant="secondary" disabled={headerLabels === null} onClick={() => update({ chatHeaderLabels: null })}>{CHAT_LABELS.copy.reset}</Button>
          <Switch aria-label={CHAT_LABELS.copy.settingsLabel} checked={headerLabels !== false} onChange={(e) => update({ chatHeaderLabels: e.target.checked ? null : false })} />
        </div>
      </Row>
      {/* ticket 1600: the Details tabs' order and hidden tabs; Reset puts them back. */}
      <Row label={INFO_TABS_LAYOUT.copy.settingsLabel} description={INFO_TABS_LAYOUT.copy.settingsHelp}>
        <Button size="xs" variant="secondary" data-info-tabs-reset disabled={tabsDefault} onClick={resetInfoTabs}>{INFO_TABS_LAYOUT.copy.reset}</Button>
      </Row>
      {/* ticket 599 */}
      {simpler ? null : <>
      <Row label={I.settingsLabel} description={I.settingsHelp}>
        <div className="flex items-center gap-2">
          <Button size="xs" variant="secondary" disabled={aboutLine === null} onClick={() => update({ chatAboutLine: null })}>{I.reset}</Button>
          <Switch aria-label={I.settingsLabel} checked={aboutLine !== false} onChange={(e) => update({ chatAboutLine: e.target.checked ? null : false })} />
        </div>
      </Row>
      <PrefRow label={I.lengthLabel} help={I.lengthHelp} value={aboutChars === null ? null : String(aboutChars)} placeholder={String(CHAT_IDENTITY.aboutChars)} invalid={I.invalid(ac.min, ac.max)} resetLabel={I.reset}
        check={(v) => whole(v, resolveAboutChars)} onCommit={(v) => update({ chatAboutChars: v === '' || Number(v) === CHAT_IDENTITY.aboutChars ? null : Number(v) })} onReset={() => update({ chatAboutChars: null })} />
      </>}
    </>
  );
}
