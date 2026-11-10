import { PHONE_ACCESS, type PhoneAccessDefault as Choice } from '#config';
import { useEffect } from 'react';
import { loadClaudeDefaults, useClaudeDefaults } from '../store/claudeDefaults';
import { useClient } from '../store/context';
import { SelectRow } from './row';

/**
 * ticket 63 and 1165: phone access (Claude Code Remote Control) for new chats. "Follow Claude Code" = the user's own `remoteControlAtStartup`
 * (~/.claude/settings.json), shown in the label; a chat's header menu can still switch it. Same three choices, labels and `settings.set` payload as before.
 */
export function PhoneAccessDefault() {
  const client = useClient();
  const claude = useClaudeDefaults((d) => d.defaults);
  useEffect(() => { void loadClaudeDefaults(client); }, [client]);
  const follow = `Follow Claude Code${claude ? ` (${claude.remoteControlAtStartup ? 'on' : 'off'})` : ''}`;
  const labels: Record<Choice, string> = { 'follow-claude': follow, on: 'On', off: 'Off' };
  return <SelectRow<Choice> k="phoneAccessDefault" options={PHONE_ACCESS.defaults.map((v) => ({ value: v, label: labels[v] }))} />;
}
