import { RENDERER } from '#config';
import { File, Folder, SquareSlash } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { Listbox, type ListboxOption, SkeletonList } from '../ui';
import { flattenEntries, rankStrings, type Trigger } from './trigger';

export const COMPOSER_MENU_ID = 'composer-menu';

export interface ComposerMenuProps {
  trigger: Trigger;
  projectId: string;
  sessionId: string | null;
  activeId: string | null;
  onActiveChange: (id: string) => void;
  onOptions: (options: ListboxOption[]) => void;
  onSelect: (insert: string) => void;
}

export function ComposerMenu({ trigger, projectId, sessionId, activeId, onActiveChange, onOptions, onSelect }: ComposerMenuProps) {
  const client = useClient();
  const root = useIdx((s) => s.projects[projectId]?.path ?? '');
  // The host lists one directory level; the query's directory part picks the level ("src/co" → src/).
  const dir = trigger.kind === '@' && trigger.query.includes('/') ? trigger.query.slice(0, trigger.query.lastIndexOf('/')) : '';
  const files = useAsync(
    () => (root ? client.call('files.tree', { root, ...(dir ? { dir } : {}) }).then(flattenEntries) : Promise.resolve([])),
    [root, dir],
  );
  const commands = useAsync(() => client.call('session.commands', { projectId, ...(sessionId ? { sessionId } : {}) }), [projectId, sessionId]);
  const source = trigger.kind === '@' ? files : commands;

  const options = useMemo<ListboxOption[]>(() => {
    if (trigger.kind === '@') {
      return rankStrings(files.data ?? [], trigger.query, RENDERER.filePickerLimit, (e) => e.path).map((e) => ({
        id: e.kind === 'dir' ? `${e.path}/` : e.path,
        label: e.kind === 'dir' ? `${e.path}/` : e.path,
        icon: e.kind === 'dir' ? <Folder aria-hidden /> : <File aria-hidden />,
      }));
    }
    return rankStrings(commands.data ?? [], trigger.query, RENDERER.filePickerLimit, (c) => c.name).map((c) => ({
      id: c.name, label: `/${c.name}`, description: c.description, icon: <SquareSlash aria-hidden />,
    }));
  }, [trigger, files.data, commands.data]);

  useEffect(() => onOptions(options), [options, onOptions]);

  return (
    <div className="glass absolute inset-x-0 bottom-full z-30 mb-2 max-h-composer-max overflow-y-auto rounded-xl border border-border shadow-menu">
      {source.status === 'loading' && !source.data ? (
        <div className="p-2"><SkeletonList rows={3} rowClassName="h-menu-item" label="Loading suggestions" /></div>
      ) : source.status === 'error' ? (
        <p role="alert" className="px-3 py-4 text-center text-sm text-error-foreground">
          {source.error} · <button type="button" className="underline" onClick={source.retry}>Retry</button>
        </p>
      ) : (
        <Listbox
          id={COMPOSER_MENU_ID}
          label={trigger.kind === '@' ? 'Files' : 'Commands'}
          options={options}
          activeId={activeId}
          onActiveChange={onActiveChange}
          onSelect={(id) => onSelect(trigger.kind === '@' ? `@${id}` : `/${id}`)}
          emptyText={trigger.kind === '@' ? 'No matching files' : 'No matching commands'}
        />
      )}
    </div>
  );
}
