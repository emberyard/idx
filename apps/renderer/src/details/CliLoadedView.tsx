import { CLI_FEATURES, CLI_LOADED } from '#config';
import { FileText, SquareTerminal } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { CliLoaded } from '../host/rpc';
import { chatCli } from '../chat/cliFeatures';
import { useOpenInTerminalConfirm } from '../chat/OpenInTerminalConfirm';
import { useIsAntigravityChat } from '../antigravity/AntigravityChat';
import { useEditor } from '../lib/editor';
import { errorMessage } from '../lib/useAsync';
import { useActions, useClient, useIdx } from '../store/context';
import { IconButton, Tooltip, Truncate } from '../ui';
import { ErrorIcon, RetryIcon } from '../ui/icons';

type Group = CliLoaded['groups'][number];
type Item = Group['items'][number];

/** Edit in terminal is offered where the CLI's own command edits the thing (not for its built-in commands, nor a CLI with no terminal switch for them). */
const editable = (g: Group, item: Item, cli: string): boolean => cli === 'claude' && g.kind !== 'commands' && !(item.scope === 'plugin');

function Row({ g, item, cli, openFile, toTerminal }: { g: Group; item: Item; cli: string; openFile: (path: string) => void; toTerminal: () => void }) {
  const editor = useEditor();
  const scope = item.scope ? CLI_LOADED.scope[item.scope] : undefined;
  return (
    <li data-loaded-item={item.name} className="flex items-start gap-2 py-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <Truncate text={item.name} full={item.path ?? item.name} className="text-sm text-foreground" />
        {item.detail && item.detail !== item.name ? <Truncate text={item.detail} className="text-xs text-muted-foreground" /> : null}
        {scope || item.source || item.disabled ? (
          <span className="min-w-0 truncate text-xs text-muted-foreground">{[scope, item.source, item.disabled ? CLI_LOADED.disabledHook : undefined].filter(Boolean).join(' · ')}</span>
        ) : null}
      </div>
      {item.path ? (
        <IconButton label={`${CLI_LOADED.openInEditor(editor.label)}: ${item.name}`} size="xs" variant="quiet" onClick={() => openFile(item.path!)}><FileText /></IconButton>
      ) : null}
      {editable(g, item, cli) ? (
        <Tooltip label={CLI_LOADED.editHint[g.kind]}><IconButton label={`${CLI_LOADED.editInTerminal}: ${item.name}`} size="xs" variant="quiet" onClick={toTerminal}><SquareTerminal /></IconButton></Tooltip>
      ) : null}
    </li>
  );
}

/**
 * ticket 239: what the CLI loaded for this chat. Read-only; read on demand (`session.cliLoaded`) when it is opened, never after a turn. A kind the CLI
 * does not report says "Not reported by <CLI>" and is never drawn as an empty list. Nothing here is typed into the CLI for the user.
 */
export function CliLoadedView({ sessionId }: { sessionId: string }) {
  const client = useClient();
  const actions = useActions();
  const editor = useEditor();
  const handoff = useOpenInTerminalConfirm();
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  const started = useIdx((s) => s.sessions[sessionId]?.providerSessionId !== undefined && s.sessions[sessionId]?.handoff === undefined);
  const cli = chatCli(kind, useIsAntigravityChat(sessionId)) ?? 'claude';
  const cliName = CLI_FEATURES.names[cli];
  const [data, setData] = useState<CliLoaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let live = true;
    setData(null); setError(null);
    client.call('session.cliLoaded', { sessionId }).then(
      (r) => { if (live) setData(r); },
      (e) => { if (live) setError(`${CLI_LOADED.failed} ${errorMessage(e)}`.trim()); },
    );
    return () => { live = false; };
  }, [client, sessionId, nonce]);
  const toTerminal = useCallback(() => {
    handoff.confirmSwitch(sessionId, () => {
      if (started) handoff.confirm(() => void actions.openChatTerminal(sessionId));
      else void actions.openChatTerminal(sessionId);
    });
  }, [actions, handoff, sessionId, started]);

  return (
    <div data-testid="cli-loaded" data-cli={cli} className="flex flex-col gap-3 p-3">
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">{CLI_LOADED.hint(cliName)} {CLI_LOADED.cli[cli].note}</p>
        <IconButton label={CLI_LOADED.reload} size="xs" variant="quiet" onClick={() => setNonce((n) => n + 1)}><RetryIcon /></IconButton>
      </div>
      {error ? <p role="alert" className="flex items-start gap-1 text-xs text-danger-text"><ErrorIcon aria-hidden className="mt-px size-icon-sm shrink-0" />{error}</p> : null}
      {!error && !data ? <p role="status" className="text-xs text-muted-foreground">{CLI_LOADED.loading(cliName)}</p> : null}
      {data?.waiting ? <p data-testid="cli-loaded-waiting" className="text-xs text-muted-foreground">{CLI_LOADED.waiting}</p> : null}
      {data && !data.waiting ? CLI_LOADED.order.map((k) => {
        const g = data.groups.find((x) => x.kind === k);
        if (!g) return null;
        return (
          <section key={k} data-loaded-group={k} data-status={g.status} aria-label={CLI_LOADED.labels[k]} className="flex flex-col">
            <h3 className="flex items-baseline justify-between gap-2 group-label text-foreground">
              <span>{CLI_LOADED.labels[k]}</span>
              {g.status === 'listed' && g.items.length > 0 ? <span className="shrink-0 font-normal text-muted-foreground">{CLI_LOADED.count(g.items.length + (g.more ?? 0))}</span> : null}
            </h3>
            {g.status === 'notReported' ? <p className="text-xs text-muted-foreground">{CLI_LOADED.notReported(cliName)}</p>
              : g.items.length === 0 ? <p className="text-xs text-muted-foreground">{CLI_LOADED.empty[k]}</p>
              : (
                <ul className="flex flex-col">
                  {g.items.map((item, i) => <Row key={`${item.name}:${i}`} g={g} item={item} cli={cli} openFile={editor.open} toTerminal={toTerminal} />)}
                  {g.more ? <li className="py-1 text-xs text-muted-foreground">{CLI_LOADED.more(g.more)}</li> : null}
                </ul>
              )}
          </section>
        );
      }) : null}
      {handoff.dialog}
    </div>
  );
}
