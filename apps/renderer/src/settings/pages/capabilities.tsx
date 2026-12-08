import { CAPABILITIES, CAPABILITIES_PAGE, CAPABILITIES_REVISION, CAPABILITIES_SEEN_KEY, capabilityById, type Capability } from '@idx/protocol/config-default-on';
import { openCompare } from '../../compare/CompareDialog';
import { useActions, useIdx } from '../../store/context';
import { useSubagentBoard } from '../../subagents/boardStore';
import { TextLink, toast } from '../../ui';
import { useSettingReveal } from '../reveal';
import { Section, SettingRow } from '../row';
import type { SettingsSection } from '../../store/store';

/**
 * ticket 1680: the "What it can do" page is gone (every switch on it already lives on the page it names). The rows that have no switch of their
 * own (always on, or a note) sit under the section they belong to, in one closed fold: a line and a Show me link.
 */
function showCapability(cap: Capability, actions: ReturnType<typeof useActions>, projectId: string | null): void {
  const target = cap.show;
  if (target.kind === 'activity') { actions.closeSettings(); actions.openActivity(); return; }
  if (target.kind === 'past') { actions.closeSettings(); actions.openProjects('past'); return; }
  if (target.kind === 'subagents') {
    actions.closeSettings();
    useSubagentBoard.getState().set(true);
    actions.openPanel('details');
    return;
  }
  if (target.kind === 'compare') {
    if (!projectId) { toast({ title: 'Open a project first' }); return; }
    actions.closeSettings();
    openCompare(projectId);
    return;
  }
  const section = target.section as SettingsSection;
  actions.openSettings(section);
  if (target.key || target.sectionName) useSettingReveal.getState().showRoute(section, { ...(target.key ? { key: target.key } : {}), ...(target.sectionName ? { section: target.sectionName } : {}) });
}

/** The rows with no control of their own, by capability id. */
export function CapabilityNotes({ ids }: { ids: readonly string[] }) {
  const actions = useActions();
  const projectId = useIdx((s) => s.activeProjectId);
  const caps = ids.map((id) => capabilityById(id)).filter((c): c is Capability => Boolean(c));
  if (caps.length === 0) return null;
  return (
    <Section name={CAPABILITIES_PAGE.notesSection}>
      <ul aria-label={CAPABILITIES_PAGE.notesSection}>
        {caps.map((cap) => (
          <li key={cap.id} data-capability={cap.id}>
            <SettingRow label={cap.name} help={cap.control.kind === 'note' && cap.reason ? cap.reason : cap.line}>
              <TextLink aria-label={`${CAPABILITIES_PAGE.showMe}: ${cap.name}`} onClick={() => showCapability(cap, actions, projectId)}>{CAPABILITIES_PAGE.showMe}</TextLink>
            </SettingRow>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** Every capability with no control of its own: the ids a section may list. */
export const NOTE_IDS: readonly string[] = CAPABILITIES.filter((c) => c.control.kind === 'always' || c.control.kind === 'note').map((c) => c.id);

export const markCapabilitiesSeen = (): void => { try { localStorage.setItem(CAPABILITIES_SEEN_KEY, CAPABILITIES_REVISION); } catch { /* shown again next launch */ } };
