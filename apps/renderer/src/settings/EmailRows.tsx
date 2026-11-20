import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { EMAIL, emailSender } from '@idx/protocol/config-email';
import { SwitchRow, TextRow, useHostSettings } from './row';

const C = BYPASS_HELD.copy;
const S = EMAIL.copy.settings;
const SENDER_KEY = { alerts: 'emailSenders.alerts', activity: 'emailSenders.activity' } as const;
/** ticket 933: the senders the app itself uses (release notes are sent by the release tooling, with the same defaults). */
const SHOWN_SENDERS: readonly (keyof typeof SENDER_KEY)[] = ['alerts', 'activity'];
/** One switch per kind of event email (all on by default). */
const EVENT_SWITCHES = [['emailChatFinished', 'chatFinished'], ['emailChatFailed', 'chatFailed'], ['emailUsageLimit', 'usageLimit'], ['emailRelease', 'release']] as const;

/**
 * ticket 916 / 933 / 957, ticket 1165: Notifications ▸ Email. Where Bypass and the other events email: the address and the four event switches.
 * A text row saves when you leave it or press Enter (typing never saves half an address).
 */
export function EmailRows() {
  return (
    <>
      <TextRow k="bypassNoticeEmail" testId="bypass-email" more={C.emailHelp} placeholder={C.emailPlaceholder} saveLabel={C.emailSave} validate={(v) => (v.trim() === '' || /^\S+@\S+\.\S+$/.test(v.trim()) ? null : S.invalidAddress)} />
      {EVENT_SWITCHES.map(([key, id]) => <SwitchRow key={key} k={key} testId={`email-${id}`} more={S.switches[id].help} />)}
    </>
  );
}

/** Notifications ▸ Advanced ▸ Email sending: the domain, the two senders, the quote switch and the key file. */
export function EmailSendingRows() {
  const settings = useHostSettings();
  const domain = (settings.data?.emailDomain ?? '').trim() || (settings.data?.bypassNoticeEmailFrom ?? '');
  return (
    <>
      <TextRow k="emailDomain" testId="email-domain" placeholder={S.domainPlaceholder} more={S.domainHelp} />
      {SHOWN_SENDERS.map((p) => <TextRow key={p} k={SENDER_KEY[p]} testId={`email-sender-${p}`} more={S.senderHelp[p]} placeholder={emailSender(p, { domain })} />)}
      <SwitchRow k="emailIncludeSaid" testId="email-include-said" more={S.saidHelp} />
      <TextRow k="bypassNoticeKeyFile" testId="bypass-key-file" path placeholder="~/.config/keys.env" more={C.emailKeyFileHelp} />
    </>
  );
}
