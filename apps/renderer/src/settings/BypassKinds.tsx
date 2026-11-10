import { BYPASS_HELD, heldKeyLabel, type SettableHeld } from '@idx/protocol/config-bypass';
import type { HostSettings } from '@idx/protocol/schemas';
import { ChevronRight, EllipsisVertical } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { useIdx } from '../store/context';
import { Button, Dialog, DialogFooter, DropdownMenu, IconButton, type MenuEntry, Segmented } from '../ui';
import { Section, SettingRow, useHostSettings } from './row';

const C = BYPASS_HELD.copy;
type Choice = 'notify' | 'hold';

/** A confirm that names exactly what changes (spec section 8: a reset that makes the app ask less or reach further asks first). */
export function ConfirmChange({ open, onOpenChange, title, body, confirm, onConfirm, testId }: {
  open: boolean; onOpenChange(o: boolean): void; title: string; body: ReactNode; confirm: string; onConfirm(): void; testId?: string;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title} initialFocusRef={cancel}>
      <div data-testid={testId} className="flex flex-col gap-3 p-4 type-ui">{body}</div>
      <DialogFooter>
        <Button ref={cancel} variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button data-testid={testId ? `${testId}-confirm` : 'confirm-change'} onClick={() => { onOpenChange(false); onConfirm(); }}>{confirm}</Button>
      </DialogFooter>
    </Dialog>
  );
}

/** One sentence ending in a full stop, as every help line does. */
const COMMAND_FIRST = /^(npm|git|sudo|ollama)\b/;
const sentence = (s: string): string => {
  const end = /[.!?]$/.test(s) ? s : `${s}.`;
  return COMMAND_FIRST.test(end) ? end : end.charAt(0).toUpperCase() + end.slice(1);
};

/**
 * ticket 916 (was ticket 739's held list): Settings ▸ Trust ▸ Bypass. Bypass never stops to ask: each risky kind runs and the person is told. Per kind: Tell me
 * (default) or Hold and ask. ticket 1165 (wave 4): the 11 kinds sit in three groups by how bad a surprise is, the reset slot and the heading ⋯ replace the Reset
 * buttons, and "Reset all to Tell me" asks first and names the change. Below the groups: what the person told Bypass to stop asking for, per project, each with Ask
 * again. Nothing here changes what a choice does: the same `approvalBypassHeld` / `approvalBypassAllowed` writes as before.
 */
export function BypassKinds() {
  const host = useHostSettings();
  const projects = useIdx((s) => s.projects);
  const [confirmAll, setConfirmAll] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [allowedOpen, setAllowedOpen] = useState(false);
  const held = host.data?.approvalBypassHeld ?? BYPASS_HELD.defaultHeld;
  const learned = host.data?.approvalBypassAllowed ?? {};
  const rows = Object.entries(learned).flatMap(([projectId, keys]) => keys.map((key) => ({ projectId, key })));
  const save = (patch: Partial<HostSettings>) => { void host.patch(patch); };
  const choose = (k: SettableHeld, c: Choice) => save({ approvalBypassHeld: c === 'hold' ? [...held.filter((x) => x !== k), k] : held.filter((x) => x !== k) });
  const isDefault = (k: SettableHeld): boolean => held.includes(k) === BYPASS_HELD.defaultHeld.includes(k);
  const changedKinds = BYPASS_HELD.rowOrder.filter((k) => !isDefault(k));
  const drop = (projectId: string, key: string) => {
    const next: Record<string, string[]> = {};
    for (const [p, keys] of Object.entries(learned)) { const left = p === projectId ? keys.filter((k) => k !== key) : [...keys]; if (left.length > 0) next[p] = left; }
    save({ approvalBypassAllowed: next });
  };
  const menu: MenuEntry[] = [{ kind: 'item', id: 'reset-held-all', label: C.resetAll, disabled: changedKinds.length === 0 || !host.ready, onSelect: () => setConfirmAll(true) }];
  return (
    <Section name={C.section} bare menu={menu} more={C.sectionHelp}>
      <div data-bypass-held-list className="flex flex-col gap-4 pt-2">
        <div data-setting-key="approvalBypassHeld" className="flex flex-col gap-4">
          {BYPASS_HELD.groups.map((g) => (
            <div key={g.id} data-bypass-group={g.id} className="flex flex-col gap-2">
              <h3 className="group-label text-muted-foreground">{g.label}</h3>
              <div className="rounded-lg border border-border bg-card">
                {g.kinds.map((k) => {
                  const row = BYPASS_HELD.categories[k];
                  const value: Choice = held.includes(k) ? 'hold' : 'notify';
                  return (
                    <SettingRow key={k} label={row.label} help={sentence(row.examples)} changed={!isDefault(k)} defaultLabel={C.notifyChoice}
                      attrs={{ 'data-held-category': k, 'data-held-choice': value, 'data-setting-item': k }}>
                      <Segmented<Choice> label={C.choiceLabel(row.label)} value={value} onValueChange={(c) => choose(k, c)} {...(host.ready ? {} : { className: 'pointer-events-none opacity-(--idx-effect-disabled-opacity)' })}
                        options={[{ value: 'notify', label: C.notifyChoice }, { value: 'hold', label: C.holdChoice }]} />
                    </SettingRow>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        <button type="button" aria-expanded={allowedOpen} data-testid="bypass-allowed-toggle" onClick={() => setAllowedOpen(!allowedOpen)}
          className="flex h-7 w-fit items-center gap-1.5 rounded-md px-1 type-meta font-medium text-muted-foreground transition-quick hover:text-foreground focus-ring">
          <ChevronRight aria-hidden className={cn('size-icon-sm transition-quick', allowedOpen && 'rotate-90')} />
          <span>{C.moreAllowed}</span>
        </button>
        {allowedOpen ? (
          <div className="flex flex-col gap-1 px-1 type-meta text-muted-foreground">
            <p><span className="font-medium text-foreground">{C.allowedTitle}: </span>{BYPASS_HELD.allowedExamples}</p>
            <p>{C.terminalNote} {C.agyNote}</p>
          </div>
        ) : null}
        {true ? (
          <div data-setting-key="approvalBypassAllowed" className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="group-label text-muted-foreground">{C.learnedTitle}</h3>
              {rows.length > 0 ? <ForgetMenu onReset={() => setConfirmStop(true)} /> : null}
            </div>
            {rows.length === 0 ? <p data-bypass-learned-empty className="type-meta text-muted-foreground">{C.learnedEmpty}</p> : (
              <div className="rounded-lg border border-border bg-card">
                {rows.map(({ projectId, key }) => (
                  <SettingRow key={`${projectId}|${key}`} label={heldKeyLabel(key)} help={sentence(projects[projectId]?.name ?? projectId)} attrs={{ 'data-bypass-learned': key, 'data-setting-item': `${projectId}|${key}` }}>
                    <Button size="sm" variant="outline" onClick={() => drop(projectId, key)}>{C.remove}</Button>
                  </SettingRow>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </div>
      <ConfirmChange open={confirmAll} onOpenChange={setConfirmAll} title={C.resetAllTitle} testId="bypass-reset-all" confirm={C.resetAll}
        body={<p>{C.resetAllBody(changedKinds.length)}</p>} onConfirm={() => save({ approvalBypassHeld: [...BYPASS_HELD.defaultHeld] })} />
      <ConfirmChange open={confirmStop} onOpenChange={setConfirmStop} title={C.resetStopTitle} testId="bypass-reset-stop" confirm={C.reset}
        body={<p>{C.resetConfirm}</p>} onConfirm={() => save({ approvalBypassAllowed: {} })} />
    </Section>
  );
}

/** The ⋯ at the right of "You said stop asking": one item, Reset (it asks first). */
function ForgetMenu({ onReset }: { onReset(): void }) {
  return (
    <DropdownMenu label={C.learnedTitle} align="end" entries={[{ kind: 'item', id: 'reset-stop', label: C.reset, onSelect: onReset }]}
      trigger={(p) => <IconButton {...p} label={`${C.learnedTitle}: more`} size="xs" variant="ghost-muted" data-testid="bypass-reset-stop-open"><EllipsisVertical aria-hidden /></IconButton>} />
  );
}
