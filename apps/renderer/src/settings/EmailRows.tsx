import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { EMAIL } from '@idx/protocol/config-email';
import { OpenListRow, SwitchRow, TextRow } from './row';

const C = BYPASS_HELD.copy;
const S = EMAIL.copy.settings;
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
      <OpenListRow name="email-events" label="Email me about" help="A chat that finishes or fails, a usage limit and a new release." keys={EVENT_SWITCHES.map(([key]) => key)}>
        {EVENT_SWITCHES.map(([key, id]) => <SwitchRow key={key} k={key} testId={`email-${id}`} more={S.switches[id].help} />)}
      </OpenListRow>
    </>
  );
}
