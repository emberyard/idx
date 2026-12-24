import { OPEN_MODE } from '#config';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { useActions, useIdx } from '../store/context';
import { homeTargetProject, isQuickChat } from '../store/selectors';
import { canStartInTerminal } from '../store/profiles';
import { Segmented } from '../ui';

const K = COMPOSER_PICKERS.copy;

/**
 * ticket 1893: Chat | Terminal for a new chat, at the right end of the row above the box, at the same place on both start screens. A pick is kept: the next New chat opens the
 * same way ("Same as last time"). Where the agent or the place cannot start in a terminal, Terminal is dimmed and says why.
 */
export function SurfaceSwitch() {
  const actions = useActions();
  const terminal = useIdx((s) => s.draft.surface === 'terminal');
  const why = useIdx((s) => {
    const place = homeTargetProject(s);
    const project = place ? s.projects[place] : undefined;
    if (!s.activeProjectId || !project || isQuickChat(project)) return K.terminalNeedsProject;
    const profile = s.profiles.find((p) => p.id === s.draft.profileId);
    return canStartInTerminal(profile) ? '' : K.noTerminal(profile?.label ?? '');
  });
  return (
    <Segmented size="xs" look="flat" label={K.opensAs} value={terminal && why === '' ? 'terminal' : 'chat'} className="shrink-0"
      onValueChange={(v) => { if (v === 'chat') actions.switchDraftToChat(); else actions.switchDraftToTerminal(); }}
      options={[
        { value: 'chat', label: OPEN_MODE.labels.chat, testId: 'opens-as-chat' },
        { value: 'terminal', label: OPEN_MODE.labels.terminal, testId: 'opens-as-terminal', ...(why ? { disabled: true, hint: why } : {}) },
      ]} />
  );
}
