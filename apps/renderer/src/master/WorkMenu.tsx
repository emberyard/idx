import { MASTER_DECISIONS as D, MASTER_FRESH as F } from '@idx/protocol/config-master-memory';
import { MoreHorizontal } from 'lucide-react';
import { useState } from 'react';
import { useClientOr, useIdx } from '../store/context';
import { DropdownMenu, IconButton, toast, type MenuEntry } from '../ui';
import { useDecisions } from './useMaster';

/**
 * ticket 1608: the Work column's menu. "Start fresh now" asks the host to start a new conversation for this coordinator chat (the host refuses mid-turn, while a question waits,
 * and for an agent that cannot; the reason is shown). Below it, the decisions the coordinator noted for this project and for all projects: choosing one removes it.
 */
export function WorkMenu({ sessionId }: { sessionId: string }) {
  const client = useClientOr();
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  const decisions = useDecisions(sessionId, true);
  const [busy, setBusy] = useState(false);
  const canFresh = kind !== undefined && F.kinds.includes(kind);
  const fresh = (): void => {
    if (!client || busy) return;
    setBusy(true);
    void client.call('master.fresh', { sessionId }).then(
      (r) => { setBusy(false); toast(r.started ? { title: F.copy.done } : { title: F.copy.blocked[r.why ?? 'below'] }); },
      () => { setBusy(false); toast({ title: F.copy.failed, tone: 'error' }); },
    );
  };
  const remove = (id: string): void => {
    if (!client) return;
    void client.call('decisions.remove', { id }).then(() => toast({ title: D.copy.removed }), () => toast({ title: D.copy.failed, tone: 'error' }));
  };
  const line = (d: { id: string; text: string; who: 'person_said' | 'inferred' }): MenuEntry => ({
    kind: 'item', id: `decision-${d.id}`, label: d.text, wrap: true, description: `${d.who === 'person_said' ? D.copy.personSaid : D.copy.inferred} · ${D.copy.removeHint}`, onSelect: () => remove(d.id),
  });
  const entries: MenuEntry[] = [
    { kind: 'item', id: 'fresh', label: F.copy.menu, description: canFresh ? F.copy.menuHint : F.copy.blocked.agent, disabled: !canFresh || busy, onSelect: fresh },
    { kind: 'separator', id: 'sep-decisions' },
    { kind: 'label', id: 'label-decisions', label: D.copy.menu },
    ...(decisions && decisions.project.length + decisions.all.length > 0
      ? [
        ...(decisions.project.length > 0 ? [{ kind: 'label', id: 'label-project', label: decisions.projectName ?? D.copy.scopeProject } as MenuEntry, ...decisions.project.map(line)] : []),
        ...(decisions.all.length > 0 ? [{ kind: 'label', id: 'label-all', label: D.copy.scopeAll } as MenuEntry, ...decisions.all.map(line)] : []),
      ]
      : [{ kind: 'item', id: 'decisions-none', label: D.copy.menuNone, disabled: true, onSelect: () => undefined } as MenuEntry]),
  ];
  return (
    <span className="flex items-center">
      <DropdownMenu label={F.copy.menu} entries={entries} align="end" openOn="first" descriptions="inline"
        trigger={(p) => <IconButton {...p} size="sm" variant="quiet" label={F.copy.menu} data-work-menu><MoreHorizontal /></IconButton>} />
    </span>
  );
}
