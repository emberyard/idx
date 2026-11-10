import { KeySwitchRow } from './KeySwitchRow';
import { Section, useHomeValue } from './row';

/** ticket 920 and 1165, Settings ▸ Connections ▸ Past chats tools: whether chats get the two read-only past-chat tools (default on). The reset slot replaces the old Reset button. */
export function PastChatsToolsCard() {
  const m = useHomeValue<boolean>('recallTools');
  return (
    <Section name="Past chats tools" title="Past chats tools">
      <KeySwitchRow k="recallTools" checked={Boolean(m.value)} disabled={!m.ready} onChange={m.set} changed={m.changed} defaultLabel={m.default ? 'On' : 'Off'} onReset={() => m.reset()}
        switchProps={{ 'data-testid': 'past-chats-tools-switch' }} />
    </Section>
  );
}
