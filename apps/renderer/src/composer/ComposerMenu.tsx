import { COMPOSER, REWIND } from '#config';
import { SquareSlash, SquareTerminal } from 'lucide-react';
import { size } from '@idx/tokens';
import { useEffect, useMemo, useRef } from 'react';
import type { SlashCommand } from '../host/rpc';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { Card, FileIcon, Listbox, TextLink, type ListboxOption, SkeletonList } from '../ui';
import { AnchoredLayer } from '../ui/AnchoredLayer';
import { flattenEntries, isTerminalOnly, rankCommands, rankPaths, type Trigger } from './trigger';

export const COMPOSER_MENU_ID = 'composer-menu';

export interface ComposerMenuProps {
  trigger: Trigger;
  /** Null on Home: `/` still lists the last commands seen; `@` has no folder to list. */
  projectId: string | null;
  sessionId: string | null;
  /** ticket 1925: the folder the chat runs in, when it is not the project's own (its own copy). */
  folder?: string | undefined;
  activeId: string | null;
  onActiveChange: (id: string) => void;
  onOptions: (options: ListboxOption[]) => void;
  onSelect: (insert: string) => void;
  /** The `/` commands the host marked terminal-only (sending one opens a terminal). */
  onCommands?: (commands: readonly SlashCommand[]) => void;
}

/**
 * `/` and `@` menus. `@` lists the whole project once per opening (host-capped) and ranks full paths, so
 * `@butn` finds `src/components/Button.tsx`; `/` shows the session's real Claude Code commands and skills.
 * Positioned above the slab (absolute): opening it never moves the layout.
 */
export function ComposerMenu({ trigger, projectId, sessionId, folder, activeId, onActiveChange, onOptions, onSelect, onCommands }: ComposerMenuProps) {
  const client = useClient();
  // ticket 76: in a short window the room above the composer can be less than the cap; the list scrolls inside it.
  const projectRoot = useIdx((s) => (projectId ? s.projects[projectId]?.path ?? '' : ''));
  const root = folder ?? projectRoot;
  // ticket 1925: a draft has no chat to ask, so it says which CLI it is for: another agent's menu never lists Claude's commands.
  const draftKind = useIdx((s) => (sessionId ? undefined : s.profiles.find((p) => p.id === s.draft.profileId)?.provider));
  const isAt = trigger.kind === '@';
  const files = useAsync(
    () => (isAt && root ? client.call('files.scan', { root, depth: COMPOSER.mentionDepth }).then((r) => flattenEntries(r.entries)) : Promise.resolve([])),
    [isAt, root],
  );
  const commands = useAsync(
    () => (isAt ? Promise.resolve([]) : client.call('session.commands', { ...(projectId ? { projectId } : {}), ...(sessionId ? { sessionId } : {}), ...(draftKind && draftKind !== 'claude' ? { kind: draftKind } : {}) })),
    [isAt, projectId, sessionId, draftKind],
  );
  // ticket 227: /rewind is the app's own (the SDK does not run it): listed whenever a chat is open, replacing the CLI's terminal-only entry.
  const withRewind = useMemo<SlashCommand[] | null>(() => (commands.data ? [
    ...commands.data.filter((c) => c.name !== REWIND.command.name),
    ...(sessionId ? [{ name: REWIND.command.name, description: REWIND.command.description }] : []),
  ] : null), [commands.data, sessionId]);
  useEffect(() => { if (withRewind) onCommands?.(withRewind); }, [withRewind, onCommands]);
  const source = isAt ? files : commands;

  const options = useMemo<ListboxOption[]>(() => {
    if (isAt) {
      return rankPaths(files.data ?? [], trigger.query, COMPOSER.mentionLimit, (e) => e.path).map((e) => {
        const base = e.path.split('/').pop() || e.path;
        const dir = e.path.slice(0, Math.max(0, e.path.length - base.length)).replace(/\/$/, '');
        return {
          id: e.kind === 'dir' ? `${e.path}/` : e.path,
          label: e.kind === 'dir' ? `${base}/` : base,
          ...(dir ? { description: dir } : {}),
          icon: <FileIcon name={base} kind={e.kind === 'dir' ? 'dir' : 'file'} />,
        };
      });
    }
    return rankCommands(withRewind ?? [], trigger.query, COMPOSER.commandLimit).map((c) => {
      const terminal = isTerminalOnly(c);
      const hint = c.argumentHint ? ` ${c.argumentHint}` : '';
      return {
        id: c.name,
        label: `/${c.name}${hint}`,
        description: terminal ? `${c.description ? `${c.description} · ` : ''}opens a terminal` : c.description,
        icon: terminal ? <SquareTerminal aria-hidden /> : <SquareSlash aria-hidden />,
      };
    });
  }, [isAt, trigger.query, files.data, withRewind]);

  useEffect(() => onOptions(options), [options, onOptions]);

  const emptyText = isAt
    ? (root ? COMPOSER.mentionEmpty : COMPOSER.mentionNeedsFolder)
    : (commands.data?.length === 0 && !trigger.query ? COMPOSER.commandWaiting : COMPOSER.commandEmpty);

  return (
    // ticket 82: opaque, not glass. It sits inside the composer slab, whose own backdrop blur is the backdrop root for
    // anything inside it, so a glass menu here could not blur what is behind it: text showed through, crisp, in dark.
    // ticket 1339: drawn in the shared floating layer (ui/AnchoredLayer) across the message box, so nothing can cut it.
    <AnchoredLayer side="top" gap={8}>{(room) => (
    <Card variant="raised" padded={false} data-composer-menu style={{ maxHeight: room === undefined ? undefined : Math.min(room, Number.parseFloat(size['composer-max'])) }} className="max-h-composer-max overflow-y-auto overscroll-contain shadow-menu">
      {source.status === 'loading' && !source.data ? (
        <div className="p-2"><SkeletonList rows={3} rowClassName="h-menu-item" label={COMPOSER.mentionLoading} /></div>
      ) : source.status === 'error' ? (
        <p role="alert" className="px-3 py-4 text-center text-sm text-error-foreground">
          {source.error} · <TextLink onClick={source.retry}>Retry</TextLink>
        </p>
      ) : (
        <Listbox
          id={COMPOSER_MENU_ID}
          label={isAt ? 'Files' : 'Commands'}
          options={options}
          activeId={activeId}
          onActiveChange={onActiveChange}
          onSelect={(id) => {
            if (isAt) { onSelect(`@${id}`); return; }
            const command = (withRewind ?? []).find((c) => c.name === id);
            onSelect(command?.insert ?? `/${id}`);
          }}
          emptyText={emptyText}
        />
      )}
    </Card>
    )}</AnchoredLayer>
  );
}
