import { AGENT_CHOICE_LABEL, LAST_USED, NEW_CHAT_CLI, PHONE_ACCESS, type PhoneAccessDefault, SANDBOX_CLEANUP_CHOICES, SANDBOX_CLEANUP_COPY } from '#config';
import { ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';
import { resetCliMemory } from '../../composer/cliMemory';
import { useAsync } from '../../lib/useAsync';
import { agentOf } from '../../store/modes';
import { loadClaudeDefaults, useClaudeDefaults } from '../../store/claudeDefaults';
import { useClient } from '../../store/context';
import { Button, DropdownMenu, Switch, toast } from '../../ui';
import { Row } from '../parts';

/**
 * ticket 1165 (L0): the rows that lived inside SettingsView.tsx, moved here unchanged (moves only). Pages L1 / L2 convert them to `S/row/*`, one by one,
 * and delete each from this file as its replacement lands.
 */

/**
 * ticket 63: phone access (Claude Code Remote Control) for new chats. "Follow Claude Code" = the user's own
 * `remoteControlAtStartup` (~/.claude/settings.json), shown in the label; a chat's header menu can still switch it.
 */
export function PhoneAccessDefaultRow() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), []);
  const claude = useClaudeDefaults((d) => d.defaults);
  useEffect(() => { void loadClaudeDefaults(client); }, [client]);
  const [picked, setPicked] = useState<PhoneAccessDefault | null>(null);
  const current: PhoneAccessDefault = picked ?? settings.data?.phoneAccessDefault ?? PHONE_ACCESS.defaultChoice;
  const follow = `Follow Claude Code${claude ? ` (${claude.remoteControlAtStartup ? 'on' : 'off'})` : ''}`;
  const labels: Record<PhoneAccessDefault, string> = { 'follow-claude': follow, on: 'On', off: 'Off' };
  const choose = (v: PhoneAccessDefault) => {
    if (v === current) return;
    setPicked(v);
    void client.call('settings.set', { phoneAccessDefault: v }).then(settings.retry, (e: unknown) => {
      setPicked(null);
      toast({ title: "Setting wasn't saved", description: e instanceof Error ? e.message : String(e), tone: 'error' });
    });
  };
  return (
    <Row label="Phone access for new chats" description="Off by default. Turn it on for one chat from its header (Continue on phone) to follow and answer it from the Claude app.">
      <DropdownMenu label="Phone access for new chats" align="end"
        entries={PHONE_ACCESS.defaults.map((v) => ({ kind: 'item', id: v, label: labels[v], checked: v === current, onSelect: () => choose(v) }))}
        trigger={(p) => <Button {...p} variant="outline" size="sm" disabled={settings.status === 'loading' && !settings.data}
          aria-label={`Phone access for new chats: ${labels[current]}`}>{labels[current]}<ChevronDown /></Button>} />
    </Row>
  );
}

/**
 * Ticket 1126: one reset per CLI. Clears what new chats remember for that CLI.
 * ticket 1176 (S1): one button that says what it does ("Reset a CLI…") opens the list of CLIs ("Reset Claude"); picking one asks inline, in the row, before it clears.
 */
export function CliMemoryReset() {
  const ids = NEW_CHAT_CLI.ids.filter((id) => id !== 'last' && id !== 'antigravity');
  const [menuOpen, setMenuOpen] = useState(false);
  const [pending, setPending] = useState<(typeof ids)[number] | null>(null);
  return (
    <Row label={LAST_USED.reset} description={LAST_USED.resetHint}>
      {pending === null ? (
        <DropdownMenu label={LAST_USED.pick} align="end" open={menuOpen} onOpenChange={setMenuOpen}
          entries={menuOpen ? ids.map((id) => ({ kind: 'item', id, label: LAST_USED.resetOne(AGENT_CHOICE_LABEL[id]), onSelect: () => setPending(id) })) : []}
          trigger={(p) => <Button {...p} variant="outline" size="sm" data-testid="cli-memory-reset">{LAST_USED.pick}<ChevronDown /></Button>} />
      ) : (
        <div className="flex items-center gap-2" data-testid="cli-memory-confirm">
          <span className="text-sm text-muted-foreground">{LAST_USED.confirm(AGENT_CHOICE_LABEL[pending])}</span>
          <Button variant="outline" size="sm" onClick={() => setPending(null)}>{LAST_USED.cancel}</Button>
          <Button size="sm" aria-label={`${LAST_USED.reset}: ${AGENT_CHOICE_LABEL[pending]}`} onClick={() => { resetCliMemory(agentOf(pending)); setPending(null); }}>{LAST_USED.resetOne(AGENT_CHOICE_LABEL[pending])}</Button>
        </div>
      )}
    </Row>
  );
}

