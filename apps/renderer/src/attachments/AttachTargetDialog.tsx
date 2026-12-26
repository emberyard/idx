import { ATTACH_MOVE } from '@idx/protocol/config-move-attachment';
import { useMemo, useRef, useState } from 'react';
import { matchScore } from '../palette/palette';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { isListedSession, placeOf, selectActiveSessionId, sessionLabel } from '../store/selectors';
import { Dialog, Listbox, moveActive, SearchField, type ListboxOption } from '../ui';
import { closeAttachPicker, landAttachments, newChatKey, useAttachPicker, type AttachTarget } from './attachPicker';

const LIST_ID = 'attach-target-list';
const NEW_ID = 'new';

/**
 * ticket 1764: "Send to another chat…" / "Move to another chat…". The chats of this window, newest first, plus New chat; typing narrows the
 * list. Choosing one puts the file in that chat's message box and closes; nothing is sent. The chat the file is in now is left out.
 */
export function AttachTargetDialog() {
  const request = useAttachPicker((s) => s.request);
  if (!request) return null;
  return <Picker request={request} />;
}

function Picker({ request }: { request: NonNullable<ReturnType<typeof useAttachPicker.getState>['request']> }) {
  const C = ATTACH_MOVE.copy;
  const store = useIdxStore();
  const actions = useActions();
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const fromId = useIdx(selectActiveSessionId);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const name = request.items.length === 1 ? request.items[0]!.name : `${request.items.length} files`;

  const { options, targets } = useMemo(() => {
    const targets = new Map<string, AttachTarget>();
    const opts: ListboxOption[] = [];
    const q = query.trim();
    const key = newChatKey(store);
    const place = key ? placeOf(projects[key]) : '';
    const newLabel = place ? C.newChatIn(place) : C.newChat;
    // A New chat start screen that is already in front is where the file is now: it is not another chat.
    if (fromId !== null && (q === '' || matchScore(q, newLabel) !== null)) {
      targets.set(NEW_ID, { kind: 'new', key });
      opts.push({ id: NEW_ID, label: newLabel, description: C.newChatHint });
    }
    const rows = Object.values(sessions)
      .filter((x) => x.id !== fromId && isListedSession(x, projects, pendingArchive))
      .map((x) => ({ x, label: sessionLabel(x), place: placeOf(projects[x.projectId]) }))
      .filter((r) => q === '' || matchScore(q, r.label, r.place) !== null)
      .sort((a, b) => b.x.lastEventAt - a.x.lastEventAt);
    for (const r of q === '' ? rows.slice(0, ATTACH_MOVE.pickerRows) : rows) {
      targets.set(`chat:${r.x.id}`, { kind: 'chat', sessionId: r.x.id, projectId: r.x.projectId });
      opts.push({ id: `chat:${r.x.id}`, label: r.label, description: r.place });
    }
    return { options: opts, targets };
  }, [query, sessions, projects, pendingArchive, fromId, store, C]);

  const activeId = active !== null && targets.has(active) ? active : options[0]?.id ?? null;
  const choose = (id: string) => {
    const target = targets.get(id);
    if (!target) return;
    closeAttachPicker();
    landAttachments(store, actions, request, target);
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) closeAttachPicker(); }} title={request.moving ? C.moveTitle(name) : C.pickerTitle(name)} description={C.pickerHelp} placement="top" initialFocusRef={input}>
      <div data-testid={ATTACH_MOVE.testIds.picker} className="flex flex-col gap-2 p-3 pt-1">
        <SearchField value={query} onValueChange={setQuery} label={C.searchLabel} placeholder={C.searchPlaceholder} inputRef={input}
          listbox={{ expanded: true, controls: LIST_ID, activeId: activeId ? `${LIST_ID}-opt-${activeId}` : null, combobox: true }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActive(moveActive(options, activeId, e.key === 'ArrowDown' ? 1 : -1)); }
            else if (e.key === 'Enter' && activeId) { e.preventDefault(); choose(activeId); }
          }} />
        <div className="max-h-tray-list-max overflow-y-auto overscroll-contain">
          <Listbox id={LIST_ID} label={C.listLabel} options={options} activeId={activeId} onActiveChange={setActive} onSelect={choose} emptyText={C.empty} />
        </div>
      </div>
    </Dialog>
  );
}
